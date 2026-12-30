import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { PackageItem } from './types.ts';
import { compressFeedback } from './feedback.ts';

async function runQmdQuery(query: string, cwd: string): Promise<string> {
  try {
    const proc = Bun.spawn(['qmd', 'query', query, '-n', '5'], {
      cwd,
      stdout: 'pipe',
      stderr: 'ignore',
    });
    const text = await new Response(proc.stdout).text();
    const code = await proc.exited;
    if (code !== 0) return '';
    return text.trim().slice(0, 2500);
  } catch {
    return '';
  }
}

export async function compilePackageContext(
  repoRoot: string,
  pkg: PackageItem,
  mode: 'implement' | 'review' | 'diagnose',
): Promise<string> {
  const sections: string[] = [
    `# Context Bundle: \`${pkg.id}\` (${mode})`,
    '',
    `- **Title:** ${pkg.title}`,
    `- **Tier:** \`${pkg.tier}\``,
    `- **Status:** \`${pkg.status}\` (attempts: ${pkg.attempts})`,
    `- **Depends on:** ${pkg.depends_on.length ? pkg.depends_on.join(', ') : 'none'}`,
    `- **Owns paths (exclusive):** ${pkg.owns_paths.map((p) => `\`${p}\``).join(', ')}`,
  ];

  if (pkg.description) {
    sections.push('', '## Task Description', '', pkg.description);
  }

  const memoryPath = join(repoRoot, '.context', 'memory.md');
  if (existsSync(memoryPath)) {
    const mem = (await readFile(memoryPath, 'utf8')).trim().slice(0, 2500);
    sections.push('', '## ICM Memory (`.context/memory.md`)', '', mem);
  }

  if (pkg.change_id) {
    const tasksPath = join(repoRoot, 'openspec', 'changes', pkg.change_id, 'tasks.md');
    if (existsSync(tasksPath)) {
      const tasks = (await readFile(tasksPath, 'utf8')).trim().slice(0, 2000);
      sections.push('', `## OpenSpec Tasks (\`${pkg.change_id}\`)`, '', tasks);
    }
  }

  const qmdHits = await runQmdQuery(`${pkg.title} ${pkg.owns_paths.join(' ')}`, repoRoot);
  if (qmdHits) {
    sections.push('', '## QMD Retrieved Snippets', '', qmdHits);
  }

  if (pkg.last_error) {
    sections.push('', '## Previous Attempt Feedback (compressed)', '', '```text', compressFeedback(pkg.last_error), '```');
  }

  return sections.join('\n');
}
