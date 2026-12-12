import type { CandidateProfile } from '../candidate/profile.js';
import type { Settings } from '../config/settings.js';
import { checkMaterial } from './cover-letter.js';

/**
 * Optional local polish through Ollama. Only a loopback URL is accepted, so personal
 * information never leaves the machine. Any output that fails checkMaterial (for
 * example a number that is not in the verified facts) is discarded and the
 * deterministic template is used instead.
 */
export async function polishWithOllama(
  draft: string,
  profile: CandidateProfile,
  job: { company_name: string; title: string },
  settings: Settings,
  fetchImpl: typeof fetch = fetch,
): Promise<{ text: string; used: boolean; reason?: string }> {
  if (!settings.ollama.enabled) return { text: draft, used: false, reason: 'disabled' };
  const url = new URL(settings.ollama.url);
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)) {
    return { text: draft, used: false, reason: 'Ollama URL must be on this machine' };
  }
  const prompt = [
    'Edit the cover letter below for flow. Rules:',
    '- Use only facts already in the letter. Do not add skills, numbers, employers, projects or claims.',
    '- Plain, direct tone. No enthusiasm words, no em dashes, no headings.',
    '- Keep it under 250 words. Return only the letter text.',
    `Role: ${job.title} at ${job.company_name}`,
    '---',
    draft,
  ].join('\n');
  try {
    const res = await fetchImpl(new URL('/api/generate', url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: settings.ollama.model, prompt, stream: false, options: { temperature: 0.2 } }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) return { text: draft, used: false, reason: `Ollama HTTP ${res.status}` };
    const out = ((await res.json()) as { response?: string }).response?.trim() ?? '';
    const check = checkMaterial(out, profile, `${draft}`);
    if (!out || check.errors.length) return { text: draft, used: false, reason: `Rejected model output: ${check.errors.join('; ')}` };
    // Every URL in the draft must survive.
    for (const link of draft.match(/https?:\/\/\S+/g) ?? []) if (!out.includes(link.replace(/[.,]$/, ''))) return { text: draft, used: false, reason: 'Model dropped a link' };
    return { text: out, used: true };
  } catch (err) {
    return { text: draft, used: false, reason: (err as Error).message };
  }
}
