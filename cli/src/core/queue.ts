import { readFile, rename, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { OrqPolicy, PackageItem, QueueState } from './types.ts';

export async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  await rename(tmpPath, filePath);
}

export async function readQueue(queuePath: string): Promise<QueueState> {
  const raw = await readFile(queuePath, 'utf8');
  return JSON.parse(raw) as QueueState;
}

export async function writeQueue(queuePath: string, queue: QueueState): Promise<void> {
  queue.updated_at = new Date().toISOString();
  await writeJsonAtomic(queuePath, queue);
}

export function normalizePattern(pattern: string): string {
  return pattern
    .replaceAll('\\', '/')
    .replace(/^\.\//, '')
    .replace(/\/+$/, '');
}

function globToRegExp(glob: string): RegExp {
  const normalized = normalizePattern(glob);
  let regex = '^';
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    const next = normalized[i + 1];
    if (ch === '*' && next === '*') {
      regex += '.*';
      i++;
      if (normalized[i + 1] === '/') i++;
    } else if (ch === '*') {
      regex += '[^/]*';
    } else if (ch === '?') {
      regex += '[^/]';
    } else if ('.+^${}()|[]\\'.includes(ch)) {
      regex += `\\${ch}`;
    } else {
      regex += ch;
    }
  }
  regex += '$';
  return new RegExp(regex);
}

function prefixBeforeWildcard(pattern: string): string {
  const norm = normalizePattern(pattern);
  const idx = norm.search(/[*?]/);
  if (idx === -1) return norm;
  return norm.slice(0, idx).replace(/\/$/, '');
}

export function patternsMayOverlap(a: string, b: string): boolean {
  const na = normalizePattern(a);
  const nb = normalizePattern(b);
  if (na === nb) return true;
  if (globToRegExp(na).test(nb) || globToRegExp(nb).test(na)) return true;

  // Handle patterns like "**/*.env" against concrete paths/dirs like "src/api/**"
  const suffixOfLeadingGlob = (p: string): string | null => {
    if (!p.startsWith('**/')) return null;
    const rest = p.slice(3);
    return rest.includes('*') || rest.includes('?') ? null : rest;
  };
  const sa = suffixOfLeadingGlob(na);
  const sb = suffixOfLeadingGlob(nb);
  if (sa && !nb.startsWith('**/')) {
    const nbBase = nb.endsWith('/**') ? nb.slice(0, -3) : nb;
    return nb === sa || nb.endsWith(`/${sa}`) || (nb.endsWith('/**') && nbBase.length === 0);
  }
  if (sb && !na.startsWith('**/')) {
    const naBase = na.endsWith('/**') ? na.slice(0, -3) : na;
    return na === sb || na.endsWith(`/${sb}`) || (na.endsWith('/**') && naBase.length === 0);
  }

  const pa = prefixBeforeWildcard(na);
  const pb = prefixBeforeWildcard(nb);
  const aWild = na.includes('*') || na.includes('?');
  const bWild = nb.includes('*') || nb.includes('?');

  if (aWild && !pa) return false;
  if (bWild && !pb) return false;
  if (pa === pb) return true;
  if (aWild && (pb.startsWith(`${pa}/`) || nb.startsWith(`${pa}/`))) return true;
  if (bWild && (pa.startsWith(`${pb}/`) || na.startsWith(`${pb}/`))) return true;
  return false;
}

export function isUnsafePath(p: string): boolean {
  const norm = normalizePattern(p);
  return norm === '' || norm.startsWith('/') || norm === '..' || norm.includes('../') || norm.endsWith('/..');
}

export function touchesProtectedPath(ownsPaths: string[], protectedPaths: string[]): string | null {
  for (const own of ownsPaths) {
    for (const prot of protectedPaths) {
      if (patternsMayOverlap(own, prot)) {
        return `${own} overlaps protected pattern ${prot}`;
      }
    }
  }
  return null;
}

export interface DagValidationResult {
  ok: boolean;
  errors: string[];
}

export function validateQueue(queue: QueueState, policy: OrqPolicy): DagValidationResult {
  const errors: string[] = [];
  const byId = new Map<string, PackageItem>();

  for (const pkg of queue.packages) {
    if (byId.has(pkg.id)) {
      errors.push(`Duplicate package id: ${pkg.id}`);
    } else {
      byId.set(pkg.id, pkg);
    }

    if (!pkg.owns_paths.length) {
      errors.push(`Package ${pkg.id} has empty owns_paths`);
    }
    for (const p of pkg.owns_paths) {
      if (isUnsafePath(p)) {
        errors.push(`Package ${pkg.id} has unsafe path: ${p}`);
      }
    }
    const protectedHit = touchesProtectedPath(pkg.owns_paths, policy.protected_paths);
    if (protectedHit) {
      errors.push(`Package ${pkg.id}: ${protectedHit}`);
    }
  }

  for (const pkg of queue.packages) {
    for (const dep of pkg.depends_on) {
      if (!byId.has(dep)) {
        errors.push(`Package ${pkg.id} depends on unknown package: ${dep}`);
      }
      if (dep === pkg.id) {
        errors.push(`Package ${pkg.id} depends on itself`);
      }
    }
  }

  // Cycle detection via DFS coloring (0=unvisited, 1=visiting, 2=done)
  const color = new Map<string, number>();
  const visit = (id: string, stack: string[]) => {
    color.set(id, 1);
    const pkg = byId.get(id);
    if (pkg) {
      for (const dep of pkg.depends_on) {
        if (!byId.has(dep)) continue;
        const c = color.get(dep) ?? 0;
        if (c === 1) {
          errors.push(`Dependency cycle detected: ${[...stack, id, dep].join(' -> ')}`);
        } else if (c === 0) {
          visit(dep, [...stack, id]);
        }
      }
    }
    color.set(id, 2);
  };

  for (const pkg of queue.packages) {
    if ((color.get(pkg.id) ?? 0) === 0) {
      visit(pkg.id, []);
    }
  }

  return { ok: errors.length === 0, errors };
}

export function selectReadyPackages(queue: QueueState, now = new Date()): PackageItem[] {
  const byId = new Map(queue.packages.map((p) => [p.id, p]));
  const activeStatuses = new Set(['in_progress', 'in_review', 'interrupted', 'in_train']);
  const activeEntries = queue.packages
    .filter((p) => activeStatuses.has(p.status))
    .map((p) => ({ id: p.id, owns_paths: p.owns_paths }));

  const candidates = queue.packages.filter((p) => {
    if (p.status !== 'pending' && p.status !== 'interrupted') return false;
    if (p.retry_after && new Date(p.retry_after).getTime() > now.getTime()) return false;
    if (!p.depends_on.every((d) => byId.get(d)?.status === 'done')) return false;
    const otherActivePaths = activeEntries
      .filter((a) => a.id !== p.id)
      .flatMap((a) => a.owns_paths);
    const collidesWithActive = p.owns_paths.some((own) =>
      otherActivePaths.some((act) => patternsMayOverlap(own, act)),
    );
    return !collidesWithActive;
  });

  // interrupted packages take priority over pending
  return candidates.sort((a, b) => {
    if (a.status === 'interrupted' && b.status !== 'interrupted') return -1;
    if (a.status !== 'interrupted' && b.status === 'interrupted') return 1;
    return a.id.localeCompare(b.id);
  });
}
