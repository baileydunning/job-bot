import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from 'playwright';
import type { FieldPlanItem } from '../answers.js';
import { cssEscape, detectBlockers, launchBrowser } from './browser.js';
import type { AdapterJob, AdapterOptions, AdapterResult, ApplicationAdapter } from './types.js';

const CONFIRMATION = /thank you for applying|application (has been |was )?(submitted|received)|we('|’)ve received your application|thanks for applying/i;
const CLOSED = /no longer (accepting applications|open|available)|job (is )?not found|position has been filled|this job (has|is) (closed|expired)/i;

export const greenhouseAdapter: ApplicationAdapter = {
  provider: 'greenhouse',
  async run(job, plan, opts) {
    const result: AdapterResult = { outcome: 'error', clickedSubmit: false, missing: [], evidence: [], filled: [] };
    fs.mkdirSync(opts.evidenceDir, { recursive: true });
    const stamp = `${job.applicationId}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    const shot = async (page: Page, name: string) => {
      const file = path.join(opts.evidenceDir, `${stamp}-${name}.png`);
      await page.screenshot({ path: file, fullPage: true }).catch(() => {});
      if (fs.existsSync(file)) result.evidence.push(file);
    };

    const browser = await launchBrowser(opts.headless);
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(15_000);
      const res = await page.goto(job.url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
      const text = await page.locator('body').innerText().catch(() => '');
      if ((res && res.status() === 404) || CLOSED.test(text)) {
        result.outcome = 'closed';
        result.reason = 'The posting is no longer accepting applications';
        await shot(page, 'closed');
        return result;
      }
      // New Greenhouse boards show the form behind an Apply button on some layouts.
      const applyButton = page.getByRole('button', { name: /^apply( for this job| now)?$/i }).first();
      if (await applyButton.isVisible().catch(() => false)) await applyButton.click().catch(() => {});

      const blocker = await detectBlockers(page);
      if (blocker) {
        result.outcome = 'blocked';
        result.reason = blocker;
        await shot(page, 'blocked');
        return result;
      }

      for (const item of plan) {
        if (item.value == null || item.value === '') continue;
        const ok = await fillItem(page, item, opts).catch((err: Error) => {
          result.reason = `${item.label}: ${err.message.split('\n')[0]}`;
          return false;
        });
        if (ok) result.filled.push(item.label);
        else if (item.required) result.missing.push(item.label);
      }

      result.missing.push(...(await emptyRequired(page)).filter((m) => !result.missing.includes(m)));
      await shot(page, 'filled');
      if (result.missing.length) {
        result.outcome = 'blocked';
        result.reason = `Required fields still empty: ${result.missing.join(', ')}`;
        return result;
      }
      if (opts.mode === 'fill-only') {
        result.outcome = 'filled';
        return result;
      }

      const submit = page.getByRole('button', { name: /submit( application)?/i }).last();
      if (opts.mode === 'handoff') {
        result.reason = 'Waiting for you to review and press Submit in the browser window';
        const confirmed = await waitForConfirmation(page, opts.handoffTimeoutMs ?? 15 * 60_000);
        result.clickedSubmit = true; // You may have pressed it; treat as sent-or-unknown from here on.
        return await finish(page, confirmed, result, shot);
      }

      if (!(await submit.isVisible().catch(() => false))) {
        result.outcome = 'blocked';
        result.reason = 'Could not find the Submit button';
        return result;
      }
      result.clickedSubmit = true;
      await submit.click();
      const confirmed = await waitForConfirmation(page, 45_000);
      return await finish(page, confirmed, result, shot);
    } catch (err) {
      result.outcome = result.clickedSubmit ? 'uncertain' : 'error';
      result.reason = (err as Error).message.split('\n')[0];
      return result;
    } finally {
      await browser.close().catch(() => {});
    }
  },
};

async function finish(
  page: Page,
  confirmed: 'confirmed' | 'challenge' | 'invalid' | 'timeout',
  result: AdapterResult,
  shot: (p: Page, n: string) => Promise<void>,
): Promise<AdapterResult> {
  await shot(page, 'after-submit');
  const text = (await page.locator('body').innerText().catch(() => '')).slice(0, 2000);
  if (confirmed === 'confirmed') {
    result.outcome = 'submitted';
    result.confirmationText = text.match(CONFIRMATION)?.[0] ?? page.url();
    return result;
  }
  if (confirmed === 'invalid') {
    // The form is still on screen with field errors, so it was not accepted.
    result.outcome = 'blocked';
    result.reason = 'The form reported validation errors after Submit';
    return result;
  }
  result.outcome = 'uncertain';
  result.reason = confirmed === 'challenge' ? 'A CAPTCHA appeared after Submit' : 'No confirmation was shown after Submit';
  return result;
}

async function waitForConfirmation(page: Page, timeoutMs: number): Promise<'confirmed' | 'challenge' | 'invalid' | 'timeout'> {
  const deadline = Date.now() + timeoutMs;
  let invalidSince: number | null = null;
  while (Date.now() < deadline) {
    if (page.isClosed()) return 'timeout';
    const text = await page.locator('body').innerText().catch(() => '');
    if (CONFIRMATION.test(text) || /\/confirmation\b|\/thank/i.test(page.url())) return 'confirmed';
    if ((await detectBlockers(page)) === 'CAPTCHA or bot check') return 'challenge';
    const invalid = await page.locator('[aria-invalid="true"], .field-error:visible, .error-message:visible').count().catch(() => 0);
    if (invalid > 0) {
      invalidSince ??= Date.now();
      if (Date.now() - invalidSince > 3000) return 'invalid';
    } else invalidSince = null;
    await page.waitForTimeout(500);
  }
  return 'timeout';
}

async function locate(page: Page, item: FieldPlanItem): Promise<Locator | null> {
  const name = item.fieldName;
  const candidates: Locator[] = [];
  if (item.type === 'file') {
    candidates.push(page.locator(`input[type="file"]#${cssEscape(name)}, input[type="file"][name="${name}"], input[type="file"][name*="[${name}]"]`));
    candidates.push(page.getByLabel(item.label.replace(/[*?]+$/, '').trim()).and(page.locator('input[type="file"]')));
  } else {
    candidates.push(page.getByLabel(item.label.replace(/[*]+$/, '').trim(), { exact: true }));
    candidates.push(page.getByLabel(item.label.replace(/[*?]+$/, '').trim()));
    candidates.push(page.locator(`#${cssEscape(name)}, [name="${name}"], [name="job_application[${name}]"]`));
  }
  for (const c of candidates) {
    const n = await c.count().catch(() => 0);
    if (n >= 1) return c.first();
  }
  return null;
}

async function fillItem(page: Page, item: FieldPlanItem, opts: AdapterOptions): Promise<boolean> {
  const el = await locate(page, item);
  if (!el) return false;
  const value = item.value!;
  switch (item.type) {
    case 'file': {
      const file = item.category === 'cover_letter' ? opts.coverLetterFile : value;
      if (!file || !fs.existsSync(file)) throw new Error(`File not found: ${file ?? '(none)'}`);
      await el.setInputFiles(file);
      return true;
    }
    case 'select':
    case 'multiselect':
      return chooseOption(page, el, value.split('|'));
    case 'checkbox':
      if (/^(yes|true|1|checked)$/i.test(value)) await el.check();
      return true;
    default:
      await el.fill(value);
      return (await el.inputValue().catch(() => value)) === value;
  }
}

async function chooseOption(page: Page, el: Locator, values: string[]): Promise<boolean> {
  const tag = await el.evaluate((n) => n.tagName.toLowerCase());
  if (tag === 'select') {
    await el.selectOption(values.map((label) => ({ label })));
    return true;
  }
  // Custom comboboxes (Greenhouse's newer boards use react-select).
  for (const v of values) {
    await el.click();
    await el.fill(v).catch(() => {});
    const option = page.getByRole('option', { name: v, exact: true }).first();
    await option.waitFor({ state: 'visible', timeout: 5000 });
    await option.click();
  }
  const shown = await el.evaluate((n) => (n.closest('[class*="select"], .field, div')?.textContent ?? '') + ((n as HTMLInputElement).value ?? ''));
  return values.every((v) => shown.includes(v));
}

/** Required inputs that are still empty, named by their labels. */
async function emptyRequired(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const els = Array.from(document.querySelectorAll<HTMLElement>('[required], [aria-required="true"]'));
    for (const el of els) {
      const input = el as HTMLInputElement;
      const style = window.getComputedStyle(el);
      const hiddenFile = input.type === 'file';
      if (!hiddenFile && (style.display === 'none' || style.visibility === 'hidden' || el.offsetParent === null)) continue;
      const empty = input.type === 'file' ? !(input.files && input.files.length) : input.type === 'checkbox' ? !input.checked : !(input.value ?? '').trim();
      if (!empty) continue;
      const id = el.getAttribute('id');
      const label = (id && document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent) || el.getAttribute('aria-label') || el.getAttribute('name') || 'field';
      out.push(label.replace(/\*/g, '').trim());
    }
    return [...new Set(out)];
  });
}
