import type { CandidateProfile } from '../candidate/profile.js';
import type { GreenhouseJob, GreenhouseQuestion } from '../discovery/providers/greenhouse.js';
import { questionKey, resolveField, type ApprovedAnswer, type FieldPlanItem, type FieldType, type QuestionCategory } from './answers.js';

const GH_TYPES: Record<string, FieldType> = {
  input_text: 'text',
  textarea: 'textarea',
  input_file: 'file',
  multi_value_single_select: 'select',
  multi_value_multi_select: 'multiselect',
  boolean: 'checkbox',
};

interface Ctx {
  profile: CandidateProfile;
  approved: Map<string, ApprovedAnswer>;
  resumePath: string;
  coverLetter: string | null;
}

/** Turn Greenhouse's published application questions into a fill plan. */
export function planFromGreenhouse(job: GreenhouseJob, ctx: Ctx): FieldPlanItem[] {
  const questions: (GreenhouseQuestion & { forceCategory?: QuestionCategory })[] = [
    ...(job.questions ?? []),
    ...(job.location_questions ?? []),
    ...(job.compliance ?? []).flatMap((c) => c.questions.map((q) => ({ ...q, forceCategory: 'demographic' as const }))),
    ...(job.demographic_questions?.questions ?? []).map((q) => ({ ...q, forceCategory: 'demographic' as const })),
  ];
  const plan: FieldPlanItem[] = [];
  for (const q of questions) {
    // Prefer the file input for résumé and cover letter; otherwise the first usable field.
    const field = q.fields.find((f) => f.type === 'input_file') ?? q.fields.find((f) => f.type !== 'input_hidden');
    if (!field) continue;
    const type = GH_TYPES[field.type] ?? 'text';
    plan.push(
      resolveField(
        {
          key: questionKey(q.label),
          label: q.label,
          fieldName: field.name,
          type,
          required: q.required,
          options: (field.values ?? []).map((v) => v.label),
          category: q.forceCategory,
        },
        ctx.profile, ctx.approved, ctx,
      ),
    );
  }
  return plan;
}

/** Standard fields every Lever / Ashby form has. Custom questions are found when the form is opened. */
export function planStandard(ctx: Ctx): FieldPlanItem[] {
  const fields: [string, string, FieldType, boolean][] = [
    ['Full name', 'name', 'text', true],
    ['Email', 'email', 'text', true],
    ['Phone', 'phone', 'text', false],
    ['Resume/CV', 'resume', 'file', true],
    ['LinkedIn URL', 'urls[LinkedIn]', 'text', false],
    ['GitHub URL', 'urls[GitHub]', 'text', false],
    ['Portfolio URL', 'urls[Portfolio]', 'text', false],
    ['Cover letter', 'comments', 'textarea', false],
  ];
  return fields.map(([label, fieldName, type, required]) =>
    resolveField({ key: questionKey(label), label, fieldName, type, required, options: [] }, ctx.profile, ctx.approved, ctx),
  );
}

export function missingRequired(plan: FieldPlanItem[]): FieldPlanItem[] {
  return plan.filter((f) => f.required && (f.value == null || f.value === ''));
}

export function needingReview(plan: FieldPlanItem[]): FieldPlanItem[] {
  return plan.filter((f) => f.needsReview);
}
