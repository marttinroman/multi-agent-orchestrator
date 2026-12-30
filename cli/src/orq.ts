#!/usr/bin/env bun
import { appendFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runInit } from './core/init.ts';
import { runDoctor } from './core/doctor.ts';
import { readQueue, selectReadyPackages, validateQueue, writeQueue } from './core/queue.ts';
import { parseFrontmatter, renderEstadoFile } from './core/render-estado.ts';
import { compilePackageContext } from './core/context.ts';
import { chooseRoute } from './core/router.ts';
import { DEFAULT_POLICY, type OrqPolicy, type QueueState } from './core/types.ts';
import { withLock } from './core/lock.ts';

function usage(): string {
  return [
    'orq — Deterministic 0-token control plane (OpenSpec + LLM Wiki + ICM + QMD)',
    '',
    'Commands:',
    '  orq init [path] [--skip-external]      Scaffold ICM, LLM Wiki, policy, queue, verify.sh, OpenSpec',
    '  orq status [path] [--render]           Show operational status (and optionally re-render estado.md)',
    '  orq validate [path]                    Validate queue.json DAG, owns_paths, and protected_paths',
    '  orq context <pkg-id> [path] [--mode m] Compile compact ICM + OpenSpec + QMD context bundle',
    '  orq route <pkg-id> [path] [--mode m]   Show hybrid routing decision (local qwen3.5:9b vs cloud)',
    '  orq wiki-log <message> [path]          Append timestamped entry to wiki/log.md',
    '  orq search <query> [path]              Query local QMD index',
    '  orq tick [path]                        Run deterministic supervisor tick under mkdir lock',
    '  orq doctor                             Verify installed toolchain',
    '',
  ].join('\n');
}

function getFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

async function loadPolicy(repoRoot: string): Promise<OrqPolicy> {
  const p = join(repoRoot, '.orq', 'policy.json');
  if (!existsSync(p)) return DEFAULT_POLICY;
  const raw = await readFile(p, 'utf8');
  return { ...DEFAULT_POLICY, ...(JSON.parse(raw) as Partial<OrqPolicy>) };
}

async function loadQueueOrExit(repoRoot: string): Promise<{ queuePath: string; queue: QueueState }> {
  const queuePath = join(repoRoot, 'queue.json');
  if (!existsSync(queuePath)) {
    throw new Error(`queue.json not found in ${repoRoot}. Run 'orq init' first.`);
  }
  return { queuePath, queue: await readQueue(queuePath) };
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') {
    console.log(usage());
    return;
  }

  switch (cmd) {
    case 'init': {
      const target = args[1] && !args[1].startsWith('--') ? args[1] : process.cwd();
      const skipExternal = args.includes('--skip-external');
      const res = await runInit(target, { skipExternal });
      console.log(`Initialized: ${res.repoRoot}`);
      console.log(`  Created (${res.created.length}): ${res.created.join(', ') || 'none'}`);
      console.log(`  Skipped (${res.skipped.length}): ${res.skipped.join(', ') || 'none'}`);
      console.log(`  OpenSpec: ${res.openspecStatus}`);
      console.log(`  QMD: ${res.qmdStatus}`);
      return;
    }

    case 'doctor': {
      const checks = await runDoctor();
      for (const c of checks) {
        const icon = c.available ? 'OK' : c.required ? 'MISS' : 'OPT';
        console.log(`[${icon.padEnd(4)}] ${c.name.padEnd(10)} ${c.detail}`);
      }
      const missingRequired = checks.some((c) => c.required && !c.available);
      if (missingRequired) process.exitCode = 1;
      return;
    }

    case 'validate': {
      const repoRoot = resolve(args[1] && !args[1].startsWith('--') ? args[1] : process.cwd());
      const policy = await loadPolicy(repoRoot);
      const { queue } = await loadQueueOrExit(repoRoot);
      const res = validateQueue(queue, policy);
      if (!res.ok) {
        console.error('Queue validation FAILED:');
        for (const e of res.errors) console.error(`  - ${e}`);
        process.exitCode = 1;
        return;
      }
      console.log(`Queue OK (${queue.packages.length} packages, milestone=${queue.milestone})`);
      return;
    }

    case 'status': {
      const repoRoot = resolve(args[1] && !args[1].startsWith('--') ? args[1] : process.cwd());
      const policy = await loadPolicy(repoRoot);
      const { queue } = await loadQueueOrExit(repoRoot);
      const estadoPath = join(repoRoot, 'estado.md');
      let estado = 'unknown';
      if (existsSync(estadoPath)) {
        const raw = await readFile(estadoPath, 'utf8');
        estado = parseFrontmatter(raw).meta.estado;
        if (args.includes('--render')) {
          await renderEstadoFile(estadoPath, queue);
        }
      }
      const ready = selectReadyPackages(queue);
      const validation = validateQueue(queue, policy);
      console.log(`Repo:      ${repoRoot}`);
      console.log(`Estado:    ${estado}`);
      console.log(`Milestone: ${queue.milestone}`);
      console.log(`Packages:  ${queue.packages.length} total | ${ready.length} ready`);
      console.log(`Routing:   local=${policy.routing.local_provider}/${policy.routing.local_model_standard} | cloud=${policy.routing.cloud_provider}/${policy.routing.cloud_model_critical}`);
      console.log(`DAG valid: ${validation.ok ? 'yes' : `NO (${validation.errors.length} errors)`}`);
      if (ready.length > 0) {
        console.log(`Ready IDs: ${ready.map((p) => p.id).join(', ')}`);
      }
      return;
    }

    case 'context': {
      const pkgId = args[1];
      if (!pkgId) throw new Error('Usage: orq context <pkg-id> [path] [--mode implement|review|diagnose]');
      const repoRoot = resolve(args[2] && !args[2].startsWith('--') ? args[2] : process.cwd());
      const mode = (getFlag(args, '--mode') ?? 'implement') as 'implement' | 'review' | 'diagnose';
      const { queue } = await loadQueueOrExit(repoRoot);
      const pkg = queue.packages.find((p) => p.id === pkgId);
      if (!pkg) throw new Error(`Package not found: ${pkgId}`);
      const bundle = await compilePackageContext(repoRoot, pkg, mode);
      console.log(bundle);
      return;
    }

    case 'route': {
      const pkgId = args[1];
      if (!pkgId) throw new Error('Usage: orq route <pkg-id> [path] [--mode implement|review|diagnose]');
      const repoRoot = resolve(args[2] && !args[2].startsWith('--') ? args[2] : process.cwd());
      const mode = (getFlag(args, '--mode') ?? 'implement') as 'implement' | 'review' | 'diagnose';
      const policy = await loadPolicy(repoRoot);
      const { queue } = await loadQueueOrExit(repoRoot);
      const pkg = queue.packages.find((p) => p.id === pkgId);
      if (!pkg) throw new Error(`Package not found: ${pkgId}`);
      console.log(JSON.stringify(chooseRoute(pkg, mode, policy), null, 2));
      return;
    }

    case 'wiki-log': {
      const message = args[1];
      if (!message) throw new Error('Usage: orq wiki-log "<message>" [path]');
      const repoRoot = resolve(args[2] && !args[2].startsWith('--') ? args[2] : process.cwd());
      const logPath = join(repoRoot, 'wiki', 'log.md');
      await appendFile(logPath, `- \`${new Date().toISOString()}\` — ${message}\n`, 'utf8');
      console.log(`Logged to ${logPath}`);
      return;
    }

    case 'search': {
      const query = args[1];
      if (!query) throw new Error('Usage: orq search "<query>" [path]');
      const repoRoot = resolve(args[2] && !args[2].startsWith('--') ? args[2] : process.cwd());
      const proc = Bun.spawn(['qmd', 'query', query], {
        cwd: repoRoot,
        stdout: 'inherit',
        stderr: 'inherit',
      });
      process.exitCode = await proc.exited;
      return;
    }

    case 'tick': {
      const repoRoot = resolve(args[1] && !args[1].startsWith('--') ? args[1] : process.cwd());
      const lockDir = join(repoRoot, '.orq', 'tick.lock');
      await withLock(lockDir, 'orq tick', async () => {
        const policy = await loadPolicy(repoRoot);
        const { queuePath, queue } = await loadQueueOrExit(repoRoot);
        const estadoPath = join(repoRoot, 'estado.md');
        const estado = existsSync(estadoPath)
          ? parseFrontmatter(await readFile(estadoPath, 'utf8')).meta.estado
          : 'detenido';

        if (estado !== 'corriendo') {
          console.log(`Tick skipped: estado=${estado}`);
          return;
        }

        const validation = validateQueue(queue, policy);
        if (!validation.ok) {
          console.error('Tick aborted (fail-closed): invalid queue.json');
          for (const e of validation.errors) console.error(`  - ${e}`);
          process.exitCode = 1;
          return;
        }

        const ready = selectReadyPackages(queue);
        console.log(`Tick OK: ${ready.length} ready package(s)`);
        for (const p of ready.slice(0, policy.max_parallel)) {
          const decision = chooseRoute(p, 'implement', policy);
          console.log(`  -> ${p.id} (${p.tier}) => ${decision.provider}/${decision.model}`);
        }
        await writeQueue(queuePath, queue);
        if (existsSync(estadoPath)) await renderEstadoFile(estadoPath, queue);
      });
      return;
    }

    default:
      console.error(`Unknown command: ${cmd}\n`);
      console.error(usage());
      process.exitCode = 2;
  }
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exitCode = 1;
});
