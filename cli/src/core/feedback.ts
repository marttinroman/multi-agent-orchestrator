const DEFAULT_MAX_CHARS = 6000;

const IMPORTANT_LINE =
  /(error|fail|failed|failure|assert|expected|received|exception|traceback|typeerror|syntaxerror|referenceerror|cannot find|ts\d{4}|✗|✖|×|PASS\b|FAIL\b|exit code|panic)/i;

/**
 * Deterministically compresses noisy test/build output into actionable lines
 * capped at maxChars (default 6000, matching the orchestrator specification).
 */
export function compressFeedback(raw: string, maxChars = DEFAULT_MAX_CHARS): string {
  const cleaned = raw.replace(/\x1b\[[0-9;]*m/g, '').trim();
  if (cleaned.length <= maxChars) return cleaned;

  const lines = cleaned.split(/\r?\n/);
  const picked: string[] = [];
  const seen = new Set<number>();

  for (let i = 0; i < lines.length; i++) {
    if (IMPORTANT_LINE.test(lines[i])) {
      for (let j = Math.max(0, i - 1); j <= Math.min(lines.length - 1, i + 2); j++) {
        if (!seen.has(j)) {
          seen.add(j);
          picked.push(lines[j]);
        }
      }
    }
  }

  const tail = lines.slice(-20);
  const candidate = picked.length > 0 ? [...picked, '--- tail ---', ...tail].join('\n') : tail.join('\n');

  if (candidate.length <= maxChars) return candidate;
  const headSize = Math.floor(maxChars * 0.65);
  const tailSize = maxChars - headSize - 40;
  return `${candidate.slice(0, headSize)}\n\n... [truncated ${candidate.length - maxChars} chars] ...\n\n${candidate.slice(-tailSize)}`;
}
