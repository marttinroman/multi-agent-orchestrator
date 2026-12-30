export interface ToolCheck {
  name: string;
  available: boolean;
  detail: string;
  required: boolean;
}

async function checkBinary(name: string, args: string[], required: boolean): Promise<ToolCheck> {
  try {
    const proc = Bun.spawn([name, ...args], { stdout: 'pipe', stderr: 'pipe' });
    const out = (await new Response(proc.stdout).text()).trim();
    const err = (await new Response(proc.stderr).text()).trim();
    const code = await proc.exited;
    const firstLine = (out || err || `exit ${code}`).split(/\r?\n/)[0].slice(0, 80);
    return { name, available: code === 0, detail: firstLine, required };
  } catch {
    return { name, available: false, detail: 'not found in PATH', required };
  }
}

export async function runDoctor(): Promise<ToolCheck[]> {
  return Promise.all([
    checkBinary('bun', ['--version'], true),
    checkBinary('git', ['--version'], true),
    checkBinary('jq', ['--version'], false),
    checkBinary('gh', ['--version'], false),
    checkBinary('openspec', ['--version'], true),
    checkBinary('qmd', ['--version'], true),
    checkBinary('ollama', ['--version'], false),
    checkBinary('pi', ['--version'], false),
    checkBinary('agy', ['--version'], false),
    checkBinary('claude', ['--version'], false),
  ]);
}
