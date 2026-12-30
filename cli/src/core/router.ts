import type { OrqPolicy, PackageItem, ReviewVerdict } from './types.ts';

export type TaskMode = 'implement' | 'review' | 'diagnose';

export interface RouteDecision {
  provider: string;
  model: string;
  mode: TaskMode;
  reason: string;
}

export const EXIT_CODES = {
  OK: 0,
  QUOTA_LIMIT: 10,
  AUTH_ERROR: 11,
  INFRA_ERROR: 12,
  TIMEOUT_WIP: 124,
} as const;

export function chooseRoute(
  pkg: PackageItem,
  mode: TaskMode,
  policy: OrqPolicy,
): RouteDecision {
  const { routing } = policy;

  if (mode === 'review') {
    const oppositeProvider =
      pkg.author_provider === routing.cloud_provider
        ? routing.local_provider
        : routing.cloud_provider;
    const model =
      oppositeProvider === routing.cloud_provider
        ? routing.cloud_model_critical
        : routing.local_model_standard;
    return {
      provider: oppositeProvider,
      model,
      mode,
      reason: `cross-review opposite to author (${pkg.author_provider ?? 'unset'})`,
    };
  }

  if (mode === 'diagnose') {
    return {
      provider: routing.cloud_provider,
      model: routing.cloud_model_critical,
      mode,
      reason: 'Level 4 diagnosis uses frontier read-only model',
    };
  }

  if (pkg.tier === 'critical') {
    return {
      provider: routing.cloud_provider,
      model: routing.cloud_model_critical,
      mode,
      reason: 'critical tier routed to frontier cloud model',
    };
  }

  return {
    provider: routing.local_provider,
    model: pkg.tier === 'fast' ? routing.local_model_fast : routing.local_model_standard,
    mode,
    reason: `${pkg.tier} tier routed to zero-marginal-cost local model`,
  };
}

export function validateReviewVerdict(raw: unknown): { ok: boolean; errors: string[]; value?: ReviewVerdict } {
  const errors: string[] = [];
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, errors: ['Verdict must be a JSON object'] };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.verdict !== 'APPROVE' && obj.verdict !== 'CHANGES_REQUESTED') {
    errors.push('verdict must be APPROVE or CHANGES_REQUESTED');
  }
  if (!['code', 'security', 'design', 'compliance'].includes(String(obj.reviewer_type))) {
    errors.push('reviewer_type must be code, security, design, or compliance');
  }
  if (typeof obj.summary !== 'string' || !obj.summary.trim()) {
    errors.push('summary must be a non-empty string');
  }
  if (!Array.isArray(obj.findings)) {
    errors.push('findings must be an array');
  } else {
    obj.findings.forEach((f, idx) => {
      if (typeof f !== 'object' || f === null) {
        errors.push(`findings[${idx}] must be an object`);
        return;
      }
      const item = f as Record<string, unknown>;
      if (!['low', 'medium', 'high', 'critical'].includes(String(item.severity))) {
        errors.push(`findings[${idx}].severity invalid`);
      }
      if (typeof item.file !== 'string') errors.push(`findings[${idx}].file must be string`);
      if (typeof item.message !== 'string') errors.push(`findings[${idx}].message must be string`);
      if (typeof item.suggestion !== 'string') errors.push(`findings[${idx}].suggestion must be string`);
    });
  }
  return errors.length === 0
    ? { ok: true, errors: [], value: obj as unknown as ReviewVerdict }
    : { ok: false, errors };
}
