import { chromium, type Browser, type Page } from 'playwright';

export async function launchBrowser(headless: boolean): Promise<Browser> {
  const executablePath = process.env.JOBBOT_CHROMIUM_PATH || undefined;
  const channel = executablePath ? undefined : process.env.JOBBOT_BROWSER_CHANNEL || undefined;
  return chromium.launch({ headless, executablePath, channel });
}

/** Signs that a person has to step in. We stop; we never try to get past these. */
export async function detectBlockers(page: Page): Promise<string | null> {
  const challenge = page.locator(
    'iframe[src*="hcaptcha"], iframe[title*="challenge" i], iframe[src*="recaptcha/api2/bframe"], iframe[src*="challenges.cloudflare.com"], iframe[src*="turnstile"]',
  );
  for (const frame of await challenge.all()) if (await frame.isVisible().catch(() => false)) return 'CAPTCHA or bot check';
  const body = (await page.locator('body').innerText().catch(() => '')).slice(0, 20_000);
  if (/verify (that )?you are (a )?human|i'?m not a robot|unusual traffic|access denied/i.test(body)) return 'Bot check page';
  if (await page.locator('input[type="password"]').first().isVisible().catch(() => false)) return 'Sign-in required';
  if (/(sign|log) in to apply|create an account to apply/i.test(body)) return 'Sign-in required';
  return null;
}

export function cssEscape(s: string): string {
  return s.replace(/([^a-zA-Z0-9_-])/g, '\\$1');
}
