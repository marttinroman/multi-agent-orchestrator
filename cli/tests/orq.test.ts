import { describe, expect, test } from 'bun:test';
import { mkdtemp, rm, readFile, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_POLICY, type QueueState } from '../src/core/types.ts';
import { patternsMayOverlap, selectReadyPackages, validateQueue } from '../src/core/queue.ts';
import { withLock } from '../src/core/lock.ts';
import { parseFrontmatter, renderEstadoContent } from '../src/core/render-estado.ts';
import { compressFeedback } from '../src/core/feedback.ts';
import { chooseRoute, validateReviewVerdict } from '../src/core/router.ts';
import { runInit } from '../src/core/init.ts';

function baseQueue(packages: QueueState['packages']): QueueState {
  return {
    version: 1,
    milestone: 'hito-1',
    updated_at: '2026-12-30T00:00:00.000Z',
    packages,
    auto_decisions: [],
  };
}

describe('queue & DAG validation', () => {
  test('detects overlapping glob patterns', () => {
    expect(patternsMayOverlap('src/api/**', 'src/api/users.ts')).toBe(true);
    expect(patternsMayOverlap('src/api/**', 'src/ui/**')).toBe(false);
    expect(patternsMayOverlap('.env', '.env')).toBe(true);
    expect(patternsMayOverlap('.env.local', '.env.*')).toBe(true);
    expect(patternsMayOverlap('src/providers/**', '**/*.env')).toBe(false);
    expect(patternsMayOverlap('apps/web/.env', '**/*.env')).toBe(true);
  });

  test('rejects cycles and protected paths', () => {
    const q = baseQueue([
      { id: 'a', title: 'A', status: 'pending', tier: 'standard', depends_on: ['b'], owns_paths: ['src/a/**'], attempts: 0 },
      { id: 'b', title: 'B', status: 'pending', tier: 'standard', depends_on: ['a'], owns_paths: ['migrations/**'], attempts: 0 },
    ]);
    const res = validateQueue(q, DEFAULT_POLICY);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes('cycle'))).toBe(true);
    expect(res.errors.some((e) => e.includes('protected'))).toBe(true);
  });

  test('rejects unsafe paths', () => {
    const q = baseQueue([
      { id: 'a', title: 'A', status: 'pending', tier: 'fast', depends_on: [], owns_paths: ['../secret'], attempts: 0 },
    ]);
    expect(validateQueue(q, DEFAULT_POLICY).ok).toBe(false);
  });

  test('selects ready packages respecting active owns_paths and prioritizing interrupted', () => {
    const q = baseQueue([
      { id: 'active', title: 'Active', status: 'in_progress', tier: 'standard', depends_on: [], owns_paths: ['src/api/**'], attempts: 1 },
      { id: 'blocked_path', title: 'Blocked path', status: 'pending', tier: 'standard', depends_on: [], owns_paths: ['src/api/auth.ts'], attempts: 0 },
      { id: 'free_pending', title: 'Free pending', status: 'pending', tier: 'fast', depends_on: [], owns_paths: ['src/ui/**'], attempts: 0 },
      { id: 'free_interrupted', title: 'Free interrupted', status: 'interrupted', tier: 'standard', depends_on: [], owns_paths: ['src/utils/**'], attempts: 1 },
    ]);
    const ready = selectReadyPackages(q);
    expect(ready.map((p) => p.id)).toEqual(['free_interrupted', 'free_pending']);
  });
});

describe('lock', () => {
  test('acquires and cleans stale lock from dead PID', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orq-lock-'));
    try {
      const lockDir = join(dir, 'tick.lock');
      await mkdir(lockDir);
      await writeFile(join(lockDir, 'owner.json'), JSON.stringify({ pid: 999999, command: 'old', acquired_at: '' }));
      const result = await withLock(lockDir, 'test', async () => 'acquired');
      expect(result).toBe('acquired');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('estado.md rendering', () => {
  test('preserves frontmatter and human notes across re-renders', () => {
    const initial = [
      '---',
      'estado: corriendo',
      'hito: hito-1',
      '---',
      '',
      '# Estado',
      '',
      '## Notas del Operador',
      'Decision importante: mantener SQLite local.',
      '',
    ].join('\n');
    const q = baseQueue([
      { id: 'pkg-01', title: 'Core', status: 'done', tier: 'critical', depends_on: [], owns_paths: ['src/core/**'], attempts: 1 },
    ]);
    const first = renderEstadoContent(initial, q);
    const second = renderEstadoContent(first, q);
    expect(parseFrontmatter(second).meta.estado).toBe('corriendo');
    expect(second).toContain('Decision importante: mantener SQLite local.');
    expect(second).toContain('pkg-01');
  });
});

describe('feedback compression', () => {
  test('caps large logs and keeps error lines', () => {
    const noise = Array.from({ length: 400 }, (_, i) => `INFO line ${i} doing normal work...`).join('\n');
    const raw = `${noise}\nFAIL tests/foo.test.ts\nAssertionError: expected 200 to equal 500\n${noise}`;
    const compressed = compressFeedback(raw, 6000);
    expect(compressed.length).toBeLessThanOrEqual(6000);
    expect(compressed).toContain('AssertionError');
  });
});

describe('router & review schema', () => {
  test('routes fast/standard to local qwen3.5:9b and critical/review to opposite cloud provider', () => {
    const fastPkg = { id: 'p1', title: 'T', status: 'pending' as const, tier: 'fast' as const, depends_on: [], owns_paths: ['src/**'], attempts: 0, author_provider: 'ollama' };
    const critPkg = { ...fastPkg, id: 'p2', tier: 'critical' as const };
    expect(chooseRoute(fastPkg, 'implement', DEFAULT_POLICY).model).toBe('qwen3.5:9b');
    expect(chooseRoute(critPkg, 'implement', DEFAULT_POLICY).provider).toBe('agy');
    expect(chooseRoute(fastPkg, 'review', DEFAULT_POLICY).provider).toBe('agy');
    expect(chooseRoute({ ...fastPkg, author_provider: 'agy' }, 'review', DEFAULT_POLICY).provider).toBe('ollama');
  });

  test('validates review verdict schema', () => {
    const ok = validateReviewVerdict({
      verdict: 'APPROVE',
      reviewer_type: 'code',
      summary: 'Clean implementation',
      findings: [],
    });
    expect(ok.ok).toBe(true);
    expect(validateReviewVerdict({ verdict: 'MAYBE' }).ok).toBe(false);
  });
});

describe('init scaffold', () => {
  test('creates ICM, LLM Wiki, queue, policy, and verify.sh idempotently', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orq-init-'));
    try {
      const r1 = await runInit(dir, { skipExternal: true });
      expect(r1.created).toContain('estado.md');
      expect(r1.created).toContain('queue.json');
      expect(r1.created).toContain('wiki/index.md');
      expect(r1.created).toContain('.context/memory.md');
      expect(r1.created).toContain('scripts/verify.sh');
      const policy = JSON.parse(await readFile(join(dir, '.orq', 'policy.json'), 'utf8'));
      expect(policy.routing.local_model_standard).toBe('qwen3.5:9b');

      const r2 = await runInit(dir, { skipExternal: true });
      expect(r2.created.length).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
