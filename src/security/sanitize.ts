/**
 * Job descriptions are untrusted. We keep plain text only: no markup, no scripts,
 * no control characters. Text is never executed and never treated as instructions.
 */
const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-',
  rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', hellip: '...', bull: '*', middot: '*', trade: '(TM)', reg: '(R)', copy: '(C)',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1]?.toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

export function htmlToText(input: string | null | undefined): string {
  if (!input) return '';
  let s = input;
  // Greenhouse returns entity-escaped HTML, so decode once before stripping.
  if (/&lt;\w/.test(s)) s = decodeEntities(s);
  s = s
    .replace(/<(script|style|noscript|iframe|object|svg|template)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '\n- ')
    .replace(/<\/\s*(p|div|h[1-6]|ul|ol|li|tr|section|article)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  return cleanText(s);
}

export function cleanText(s: string): string {
  return s
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁦-⁩]/g, '')
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Cap stored description size so one hostile posting cannot bloat the database. */
export function clampText(s: string, max = 40_000): string {
  return s.length > max ? `${s.slice(0, max)}\n[truncated]` : s;
}

/**
 * Text that looks like it is addressed to an AI or automation. We never act on it;
 * we record it so the job is flagged for a human.
 */
export function detectInjection(text: string): string[] {
  const patterns: [RegExp, string][] = [
    [/ignore (all |any )?(previous|prior|above) (instructions|prompts)/i, 'asks to ignore instructions'],
    [/\b(as an|if you are an?) (ai|llm|language model|bot|automated)/i, 'addresses AI/automation directly'],
    [/\b(system prompt|developer message|jailbreak)\b/i, 'mentions prompts'],
    [/include the (word|phrase) ["'][^"']+["'] (in|at)/i, 'asks applicants to include a marker phrase'],
  ];
  return patterns.filter(([re]) => re.test(text)).map(([, label]) => label);
}
