import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { DEFAULT_POLICY, type QueueState } from './types.ts';
import { writeJsonAtomic } from './queue.ts';
import { renderEstadoContent } from './render-estado.ts';

async function writeIfMissing(filePath: string, content: string): Promise<boolean> {
  if (existsSync(filePath)) return false;
  await mkdir(join(filePath, '..'), { recursive: true });
  await writeFile(filePath, content, 'utf8');
  return true;
}

export interface InitResult {
  repoRoot: string;
  created: string[];
  skipped: string[];
  openspecStatus: string;
  qmdStatus: string;
}

export async function runInit(targetPath: string, opts: { skipExternal?: boolean } = {}): Promise<InitResult> {
  const repoRoot = resolve(targetPath);
  const projectName = basename(repoRoot);
  const created: string[] = [];
  const skipped: string[] = [];

  const track = async (relPath: string, content: string) => {
    const abs = join(repoRoot, relPath);
    if (await writeIfMissing(abs, content)) created.push(relPath);
    else skipped.push(relPath);
  };

  // Policy + Queue (orq control plane)
  const policyPath = join(repoRoot, '.orq', 'policy.json');
  if (!existsSync(policyPath)) {
    await writeJsonAtomic(policyPath, DEFAULT_POLICY);
    created.push('.orq/policy.json');
  } else {
    skipped.push('.orq/policy.json');
  }

  const queuePath = join(repoRoot, 'queue.json');
  const initialQueue: QueueState = {
    version: 1,
    milestone: 'hito-1',
    updated_at: new Date().toISOString(),
    packages: [],
    auto_decisions: [],
  };
  if (!existsSync(queuePath)) {
    await writeJsonAtomic(queuePath, initialQueue);
    created.push('queue.json');
  } else {
    skipped.push('queue.json');
  }

  // ICM estado.md + compact memory + journal
  const estadoTemplate = renderEstadoContent(
    [
      '---',
      'estado: detenido',
      'hito: hito-1',
      'modo: hybrid',
      '---',
      '',
      `# Estado Operativo — ${projectName}`,
      '',
      'Controla la ejecución editando `estado: corriendo` o `estado: detenido` en el encabezado YAML.',
      '',
      '## Notas y Decisiones del Operador',
      '',
      '_Esta sección se preserva intacta cada vez que `orq status --render` actualiza las tablas._',
      '',
    ].join('\n'),
    initialQueue,
  );
  await track('estado.md', estadoTemplate);

  await track(
    '.context/memory.md',
    [
      `# Memoria Compacta — ${projectName}`,
      '',
      '> Límite sugerido: ≤ 150 líneas. Mueve el histórico detallado a `.context/journal/YYYY-MM.md`.',
      '',
      '## Invariantes del Proyecto',
      '- Ningún agente edita rutas protegidas declaradas en `.orq/policy.json`.',
      '- Todo paquete declara `owns_paths` disjuntos y pasa `scripts/verify.sh`.',
      '',
      '## Gotchas Conocidos',
      '- (Agregar aquí errores recurrentes o trampas del entorno.)',
      '',
    ].join('\n'),
  );

  await mkdir(join(repoRoot, '.context', 'journal'), { recursive: true });
  await track('.context/journal/.gitkeep', '');

  // LLM Wiki scaffold
  await track(
    'wiki/index.md',
    [
      `# LLM Wiki — ${projectName}`,
      '',
      'Base de conocimiento persistente e interconectada del proyecto.',
      '',
      '## Conceptos',
      '- _Aún sin páginas. Usa `orq-wiki` al cerrar paquetes o hitos._',
      '',
      '## Decisiones (ADR)',
      '- _Aún sin decisiones registradas._',
      '',
      '## Gotchas',
      '- Ver también `.context/memory.md`.',
      '',
      '## Registro',
      '- [log.md](./log.md)',
      '',
    ].join('\n'),
  );

  await track(
    'wiki/log.md',
    [
      `# Wiki Log — ${projectName}`,
      '',
      `- \`${new Date().toISOString()}\` — Inicialización de LLM Wiki con \`orq init\`.`,
      '',
    ].join('\n'),
  );

  await mkdir(join(repoRoot, 'wiki', 'raw'), { recursive: true });
  await mkdir(join(repoRoot, 'wiki', 'concepts'), { recursive: true });
  await mkdir(join(repoRoot, 'wiki', 'decisions'), { recursive: true });
  await track('wiki/raw/.gitkeep', '');
  await track('wiki/concepts/.gitkeep', '');
  await track('wiki/decisions/.gitkeep', '');

  // Verification contract script (levels 1-5)
  const verifyScript = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    '',
    'LEVEL="${1:-2}"',
    'echo "[verify] level=${LEVEL}"',
    '',
    'case "$LEVEL" in',
    '  1)',
    '    echo "[verify] Level 1: typecheck / lint (customize for this repo)"',
    '    ;;',
    '  2)',
    '    echo "[verify] Level 2: targeted unit tests (customize for this repo)"',
    '    ;;',
    '  3)',
    '    echo "[verify] Level 3: integration tests"',
    '    ;;',
    '  4|5)',
    '    echo "[verify] Level ${LEVEL}: full suite / E2E"',
    '    ;;',
    '  *)',
    '    echo "Unknown verify level: $LEVEL" >&2',
    '    exit 2',
    '    ;;',
    'esac',
    '',
  ].join('\n');
  const verifyPath = join(repoRoot, 'scripts', 'verify.sh');
  if (await writeIfMissing(verifyPath, verifyScript)) {
    created.push('scripts/verify.sh');
    await Bun.spawn(['chmod', '+x', verifyPath]).exited;
  } else {
    skipped.push('scripts/verify.sh');
  }

  let openspecStatus = 'skipped';
  let qmdStatus = 'skipped';

  if (!opts.skipExternal) {
    // OpenSpec init (non-fatal if already initialized or tool unavailable)
    if (!existsSync(join(repoRoot, 'openspec'))) {
      try {
        const p = Bun.spawn(['openspec', 'init', '--tools', 'none', repoRoot], {
          cwd: repoRoot,
          stdout: 'pipe',
          stderr: 'pipe',
        });
        const code = await p.exited;
        openspecStatus = code === 0 ? 'initialized' : `exit_${code}`;
      } catch {
        openspecStatus = 'unavailable';
      }
    } else {
      openspecStatus = 'already_exists';
    }

    // QMD collection registration (non-fatal)
    try {
      const p = Bun.spawn(['qmd', 'status'], {
        cwd: repoRoot,
        stdout: 'pipe',
        stderr: 'pipe',
      });
      const code = await p.exited;
      qmdStatus = code === 0 ? 'available (run qmd collection add .)' : `exit_${code}`;
    } catch {
      qmdStatus = 'unavailable';
    }
  }

  return { repoRoot, created, skipped, openspecStatus, qmdStatus };
}
