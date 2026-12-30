import { readFile, writeFile } from 'node:fs/promises';
import type { QueueState } from './types.ts';

const START_MARKER = '<!-- ORQ:BEGIN_AUTO -->';
const END_MARKER = '<!-- ORQ:END_AUTO -->';

export interface EstadoFrontmatter {
  estado: 'corriendo' | 'detenido' | 'pausado-limite';
  hito?: string;
  modo?: string;
  [key: string]: string | undefined;
}

export function parseFrontmatter(content: string): { meta: EstadoFrontmatter; body: string } {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { meta: { estado: 'detenido' }, body: content };
  }
  const meta: EstadoFrontmatter = { estado: 'detenido' };
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (key) meta[key] = val;
  }
  if (meta.estado !== 'corriendo' && meta.estado !== 'detenido' && meta.estado !== 'pausado-limite') {
    meta.estado = 'detenido';
  }
  return { meta, body: match[2] };
}

export function buildAutoSection(queue: QueueState): string {
  const counts: Record<string, number> = {
    pending: 0,
    in_progress: 0,
    in_review: 0,
    in_train: 0,
    interrupted: 0,
    blocked: 0,
    done: 0,
  };
  for (const pkg of queue.packages) {
    counts[pkg.status] = (counts[pkg.status] ?? 0) + 1;
  }

  const lines: string[] = [
    START_MARKER,
    `## Resumen (${queue.milestone || 'sin-hito'})`,
    '',
    `Actualizado: \`${queue.updated_at}\``,
    '',
    '| Estado | Cantidad |',
    '| --- | ---: |',
    ...Object.entries(counts).map(([k, v]) => `| \`${k}\` | ${v} |`),
    '',
    '## Paquetes',
    '',
    '| ID | Estado | Tier | Intentos | Depende de | Rutas (`owns_paths`) | Título |',
    '| --- | --- | --- | ---: | --- | --- | --- |',
  ];

  if (queue.packages.length === 0) {
    lines.push('| _vacío_ | - | - | - | - | - | Sin paquetes en cola |');
  } else {
    for (const p of queue.packages) {
      const deps = p.depends_on.length ? p.depends_on.join(', ') : '-';
      const paths = p.owns_paths.join(', ');
      lines.push(`| \`${p.id}\` | \`${p.status}\` | \`${p.tier}\` | ${p.attempts} | ${deps} | \`${paths}\` | ${p.title} |`);
    }
  }

  const blocking = queue.packages.filter((p) => p.status === 'blocked');
  lines.push('', '## Pendientes bloqueantes (Nivel 5)', '');
  if (blocking.length === 0) {
    lines.push('- Ninguno.');
  } else {
    for (const b of blocking) {
      lines.push(`- \`${b.id}\`: ${b.last_error ?? 'Intentos agotados / requiere decisión.'}`);
    }
  }

  const recentDecisions = queue.auto_decisions.slice(-10);
  if (recentDecisions.length > 0) {
    lines.push('', '## Decisiones automáticas recientes', '');
    for (const d of recentDecisions) {
      lines.push(`- \`${d.ts}\` [N${d.level}] \`${d.package_id}\` → **${d.action}**: ${d.reason}`);
    }
  }

  lines.push(END_MARKER);
  return lines.join('\n');
}

/**
 * Regenerates the auto-managed section of estado.md while strictly preserving
 * the YAML frontmatter and all operator-written sections outside ORQ markers.
 */
export function renderEstadoContent(existingContent: string, queue: QueueState): string {
  const autoBlock = buildAutoSection(queue);
  const startIdx = existingContent.indexOf(START_MARKER);
  const endIdx = existingContent.indexOf(END_MARKER);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = existingContent.slice(0, startIdx);
    const after = existingContent.slice(endIdx + END_MARKER.length);
    return `${before}${autoBlock}${after}`;
  }

  const trimmed = existingContent.trimEnd();
  return `${trimmed}\n\n${autoBlock}\n`;
}

export async function renderEstadoFile(estadoPath: string, queue: QueueState): Promise<void> {
  const existing = await readFile(estadoPath, 'utf8');
  const next = renderEstadoContent(existing, queue);
  await writeFile(estadoPath, next, 'utf8');
}
