import type { FieldPlanItem } from '../answers.js';

export type AdapterMode =
  /** Fill everything, capture evidence, never click submit. */
  | 'fill-only'
  /** Fill and click submit, then look for confirmation. */
  | 'submit'
  /** Fill in a visible browser and wait for you to press submit yourself. */
  | 'handoff';

export interface AdapterJob {
  id: number;
  applicationId: number;
  url: string;
  company: string;
  title: string;
}

export interface AdapterOptions {
  mode: AdapterMode;
  evidenceDir: string;
  coverLetterFile: string | null;
  headless: boolean;
  /** How long handoff mode waits for you to submit. */
  handoffTimeoutMs?: number;
}

export interface AdapterResult {
  outcome: 'filled' | 'submitted' | 'uncertain' | 'blocked' | 'closed' | 'error';
  /** True once the submit control was clicked. Anything after that is never retried automatically. */
  clickedSubmit: boolean;
  reason?: string;
  missing: string[];
  evidence: string[];
  confirmationText?: string;
  filled: string[];
}

export interface ApplicationAdapter {
  provider: string;
  run(job: AdapterJob, plan: FieldPlanItem[], opts: AdapterOptions): Promise<AdapterResult>;
}
