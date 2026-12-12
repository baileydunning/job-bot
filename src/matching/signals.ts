/** Phrase patterns that indicate customer-facing work versus building product. */
export const CUSTOMER_PATTERNS: [RegExp, string][] = [
  [/\b(customer|client)[- ]facing\b/i, 'customer-facing'],
  [/\bwork(ing)? (closely |directly )?with (our |enterprise |strategic )?(customers|clients|prospects) to (implement|integrate|deploy|onboard|design solutions|solve)/i, 'implementing for customers'],
  [/\b(pre-?sales|sales cycles?|sales team|account executives?|sales engineers?)\b/i, 'sales involvement'],
  [/\b(implementations?|onboarding|deployments?|integrations?) (for|of|with) (enterprise |new |our )?(customers|clients)\b/i, 'customer implementations'],
  [/\bcustomer (deployments?|implementations?|integrations?|onboarding|engagements?)\b/i, 'customer implementations'],
  [/\btechnical account (management|manager)\b/i, 'account management'],
  [/\bproofs?[- ]of[- ]concepts?\b|\bpocs?\b/i, 'proofs of concept'],
  [/\b(demos?|demonstrations?) (to|for) (prospects|customers|clients)\b|\bproduct demos?\b/i, 'sales demos'],
  [/\bprofessional services\b|\bconsulting (engagements?|services)\b|\bstatements? of work\b/i, 'consulting'],
  [/\btravel to (customer|client) sites?\b|\bon-?site (with|at) (customers|clients)\b/i, 'customer-site travel'],
  [/\bpost-sales\b|\bcustomer success\b|\brenewals?\b|\bupsell\b/i, 'post-sales'],
  [/\b(trusted|technical) advisor\b/i, 'advisor role'],
  [/\bsupport tickets?\b|\bescalations?\b|\bon-call support for customers\b/i, 'support escalations'],
  [/\bsales quota\b|\bcommission[- ](plan|based|structure|only)\b|\bon commission\b/i, 'quota or commission'],
];

export const PRODUCT_PATTERNS: [RegExp, string][] = [
  [/\b(build|building|built|develop|developing|ship|shipping)\b[^.\n]{0,60}\b(features?|products?|applications?|apps?|experiences?|ui|interfaces?|tools?|systems?|services?|games?)\b/i, 'builds product'],
  [/\b(design|designing) and (build|implement|develop)/i, 'designs and builds'],
  [/\bwrit(e|ing) (clean|high[- ]quality|maintainable|well[- ]tested|production)?\s?code\b/i, 'writes code'],
  [/\bend[- ]to[- ]end\b/i, 'end-to-end ownership'],
  [/\b(product|design) (team|managers?|designers?)\b/i, 'works with product and design'],
  [/\bcode reviews?\b/i, 'code review'],
  [/\b(architecture|architect)\b/i, 'architecture'],
  [/\b(unit|integration|automated|end-to-end) tests?\b|\btesting\b/i, 'testing'],
  [/\b(user|player|learner|customer) experience\b|\bux\b/i, 'user experience'],
  [/\bcodebase\b|\brefactor/i, 'codebase work'],
  [/\b(performance|scalab(le|ility)|reliab(le|ility))\b/i, 'performance and reliability'],
  [/\b(frontend|front-end|ui|components?|web app(lication)?s?)\b/i, 'frontend work'],
  [/\b(gameplay|game systems?|game mechanics)\b/i, 'gameplay systems'],
  [/\b(prototype|prototyping|iterate|iteration|experiment(s|ation)?)\b/i, 'iteration'],
];

export function hits(patterns: [RegExp, string][], text: string): string[] {
  return [...new Set(patterns.filter(([re]) => re.test(text)).map(([, label]) => label))];
}

/** The largest "N+ years" figure that reads like a requirement. */
export function requiredYears(text: string): number | null {
  let max: number | null = null;
  for (const m of text.matchAll(/(\d{1,2})\s*(?:\+|plus)?\s*(?:-|–|to)?\s*(?:\d{1,2}\s*)?\+?\s*years?(?:'|’)?\s+(?:of\s+)?(?:professional\s+|relevant\s+|industry\s+|hands-on\s+)?(?:experience|exp\b|building|working|developing|writing|in\b)/gi)) {
    const n = Number(m[1]);
    const window = text.slice(Math.max(0, (m.index ?? 0) - 80), (m.index ?? 0) + 40).toLowerCase();
    if (/\b(bonus|nice to have|preferred|a plus|ideally)\b/.test(window)) continue;
    if (n > 0 && n <= 20 && (max === null || n > max)) max = n;
  }
  return max;
}

export const NON_SOFTWARE_TITLE = /\b(mechanical|electrical|hardware|civil|chemical|manufacturing|process|firmware|embedded|rf|analog|network|structural|optical|audio)\b[^,]*\bengineer/i;
export const OFF_FAMILY_TITLE = /\b(data|machine learning|ml|ai research|research scientist|security|site reliability|sre|devops|database|qa|quality|test automation|ios|android|mobile|backend|back-end|java|golang|\.net|salesforce|sap)\b/i;
export const SOFTWARE_TITLE = /\b(engineer|developer|programmer|technologist|swe|architect)\b/i;
