export type PackageStatus =
  | 'pending'
  | 'in_progress'
  | 'in_review'
  | 'in_train'
  | 'interrupted'
  | 'blocked'
  | 'done';

export type PackageTier = 'fast' | 'standard' | 'critical';

export interface PackageItem {
  id: string;
  title: string;
  description?: string;
  change_id?: string;
  status: PackageStatus;
  tier: PackageTier;
  role?: string;
  depends_on: string[];
  owns_paths: string[];
  attempts: number;
  max_attempts?: number;
  author_provider?: string;
  last_reviewed_sha?: string;
  resume_at?: 'implement' | 'review' | 'ship';
  retry_after?: string;
  last_error?: string;
  commit_sha?: string;
  branch?: string;
}

export interface AutoDecision {
  ts: string;
  level: 1 | 2 | 3 | 4 | 5;
  package_id: string;
  action: string;
  reason: string;
}

export interface QueueState {
  version: 1;
  milestone: string;
  updated_at: string;
  packages: PackageItem[];
  auto_decisions: AutoDecision[];
}

export interface OrqPolicy {
  max_parallel: number;
  max_heavy_tests: number;
  max_attempts: number;
  tren: {
    n: number;
    hours: number;
  };
  revision_espera_max_h: number;
  ram_min_mb: number;
  por_worker_mb: number;
  disco_min_gb: number;
  limpieza_gb: number;
  protected_paths: string[];
  routing: {
    local_provider: string;
    local_model_fast: string;
    local_model_standard: string;
    cloud_provider: string;
    cloud_model_fast: string;
    cloud_model_critical: string;
  };
}

export interface ReviewFinding {
  severity: 'low' | 'medium' | 'high' | 'critical';
  file: string;
  line?: number;
  message: string;
  suggestion: string;
}

export interface ReviewVerdict {
  verdict: 'APPROVE' | 'CHANGES_REQUESTED';
  reviewer_type: 'code' | 'security' | 'design' | 'compliance';
  summary: string;
  findings: ReviewFinding[];
}

export const DEFAULT_POLICY: OrqPolicy = {
  max_parallel: 6,
  max_heavy_tests: 2,
  max_attempts: 3,
  tren: { n: 5, hours: 3 },
  revision_espera_max_h: 6,
  ram_min_mb: 1536,
  por_worker_mb: 700,
  disco_min_gb: 15,
  limpieza_gb: 20,
  protected_paths: [
    '.env',
    '.env.*',
    '**/*.env',
    'migrations/**',
    'firestore.rules',
    'storage.rules',
    '.github/workflows/**',
    'docker-compose*.yml',
  ],
  routing: {
    local_provider: 'ollama',
    local_model_fast: 'qwen3.5:9b',
    local_model_standard: 'qwen3.5:9b',
    cloud_provider: 'agy',
    cloud_model_fast: 'hydrogen',
    cloud_model_critical: 'neon',
  },
};
