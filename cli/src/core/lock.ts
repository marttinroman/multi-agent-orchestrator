import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface LockInfo {
  pid: number;
  command: string;
  acquired_at: string;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
}

/**
 * Atomic POSIX directory lock (mkdir syscall is atomic).
 * Cleans stale locks automatically if the owning PID is no longer alive.
 */
export async function acquireLock(lockDir: string, command: string): Promise<() => Promise<void>> {
  const metaPath = join(lockDir, 'owner.json');

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await mkdir(lockDir, { recursive: false });
      const info: LockInfo = {
        pid: process.pid,
        command,
        acquired_at: new Date().toISOString(),
      };
      await writeFile(metaPath, `${JSON.stringify(info, null, 2)}\n`, 'utf8');
      return async () => {
        await rm(lockDir, { recursive: true, force: true });
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      try {
        const raw = await readFile(metaPath, 'utf8');
        const info = JSON.parse(raw) as Partial<LockInfo>;
        if (typeof info.pid === 'number' && !isPidAlive(info.pid)) {
          await rm(lockDir, { recursive: true, force: true });
          continue;
        }
        throw new Error(`Lock busy: ${lockDir} (pid=${info.pid ?? 'unknown'}, cmd=${info.command ?? 'unknown'})`);
      } catch (inner) {
        if ((inner as Error).message.startsWith('Lock busy:')) throw inner;
        throw new Error(`Lock busy or unreadable: ${lockDir}`);
      }
    }
  }

  throw new Error(`Could not acquire lock: ${lockDir}`);
}

export async function withLock<T>(
  lockDir: string,
  command: string,
  fn: () => Promise<T>,
): Promise<T> {
  const release = await acquireLock(lockDir, command);
  try {
    return await fn();
  } finally {
    await release();
  }
}
