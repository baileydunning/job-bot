import crypto from 'node:crypto';
import type { Compensation, RemoteEligibility } from './types.js';

// ---------------------------------------------------------------- URLs and identity

const TRACKING_PARAMS = /^(utm_|gh_src|gh_jid$|lever-|source$|src$|ref$|referrer$|trk|fbclid|gclid)/i;

export function normalizeUrl(input: string): string {
  try {
    const u = new URL(input.trim());
    u.hash = '';
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, '');
    u.protocol = 'https:';
    const keep = new URLSearchParams();
    for (const [k, v] of u.searchParams) if (!TRACKING_PARAMS.test(k)) keep.append(k, v);
    keep.sort();
    u.search = keep.toString();
    u.pathname = u.pathname.replace(/\/(apply|application)\/?$/i, '').replace(/\/+$/, '') || '/';
    return u.toString();
  } catch {
    return input.trim().toLowerCase();
  }
}

export function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\b(inc|llc|ltd|corp|co|corporation|company|pbc|gmbh)\b\.?/g, '')
    .replace(/\b(sr)\b\.?/g, 'senior')
    .replace(/\b(jr)\b\.?/g, 'junior')
    .replace(/front[\s-]?end/g, 'frontend')
    .replace(/full[\s-]?stack/g, 'fullstack')
    .replace(/back[\s-]?end/g, 'backend')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Same company + same title + same broad location = same job, whichever board it came from. */
export function jobFingerprint(company: string, title: string, location: string | null): string {
  const loc = normalizeName(location ?? '').replace(/\b(united states|usa|us)\b/g, 'us').replace(/\bremote\b/g, 'remote');
  const key = `${normalizeName(company)}|${normalizeName(title)}|${loc}`;
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 32);
}

// ---------------------------------------------------------------- compensation

const NUM = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)`;
const RANGE_RE = new RegExp(
  String.raw`(?:\$|USD\s?|US\$)\s?${NUM}\s?([kK])?(?:\s*(?:\/|per)\s*(?:hour|hr|year|yr))?\s*(?:-|–|—|to)\s*(?:\$|USD\s?|US\$)?\s?${NUM}\s?([kK])?` +
    String.raw`(?:\s*(?:USD))?(\s*(?:\/|per|an|a)\s*(?:hour|hr|year|yr|annum|annually))?`,
  'g',
);

export function parseCompensation(text: string | null | undefined): Compensation {
  const empty: Compensation = { min: null, max: null, currency: null, interval: null, raw: null };
  if (!text) return empty;
  const candidates: { min: number; max: number; interval: Compensation['interval']; raw: string; idx: number }[] = [];
  for (const m of text.matchAll(RANGE_RE)) {
    let a = toNum(m[1]!);
    let b = toNum(m[3]!);
    const ka = !!m[2];
    const kb = !!m[4];
    if (ka) a *= 1000;
    if (kb) b *= 1000;
    if (!ka && kb && a < 1000) a *= 1000; // "$120 - $150k"
    const unit = (m[5] ?? '').toLowerCase();
    let interval: Compensation['interval'] = /hour|hr/.test(unit) ? 'hour' : /year|yr|annum|annual/.test(unit) ? 'year' : 'unknown';
    if (interval === 'unknown') {
      if (/\/\s*(hour|hr)|per hour|hourly/i.test(m[0])) interval = 'hour';
      else if (b >= 20_000) interval = 'year';
      else continue; // small unlabeled figures are not pay
    }
    if (interval === 'hour') {
      a *= 2080;
      b *= 2080;
    }
    if (a > b) [a, b] = [b, a];
    if (b < 15_000 || b > 2_000_000) continue; // not a salary
    candidates.push({ min: a, max: b, interval, raw: m[0].trim(), idx: m.index ?? 0 });
  }
  if (!candidates.length) {
    const single = text.match(/(?:base salary|salary|compensation)[^$\n]{0,40}\$\s?(\d{2,3}(?:,\d{3})+|\d{2,3})\s?([kK])?/i);
    if (single) {
      let v = toNum(single[1]!);
      if (single[2]) v *= 1000;
      if (v >= 15_000) return { min: v, max: null, currency: 'USD', interval: 'year', raw: single[0].trim() };
    }
    return empty;
  }
  // Prefer a range that sits near pay vocabulary; otherwise the first.
  const scored = candidates.map((c) => {
    const window = text.slice(Math.max(0, c.idx - 200), c.idx).toLowerCase();
    const near = /(salary|base|compensation|pay|range|ote|annual)/.test(window) ? 1 : 0;
    return { c, near };
  });
  scored.sort((x, y) => y.near - x.near || x.c.idx - y.c.idx);
  const best = scored[0]!.c;
  return { min: best.min, max: best.max, currency: 'USD', interval: best.interval, raw: best.raw };
}

function toNum(s: string): number {
  return Number(s.replace(/,/g, ''));
}

// ---------------------------------------------------------------- remote eligibility

export const US_STATES: [string, string][] = [
  ['Alabama', 'AL'], ['Alaska', 'AK'], ['Arizona', 'AZ'], ['Arkansas', 'AR'], ['California', 'CA'],
  ['Colorado', 'CO'], ['Connecticut', 'CT'], ['Delaware', 'DE'], ['Florida', 'FL'], ['Georgia', 'GA'],
  ['Hawaii', 'HI'], ['Idaho', 'ID'], ['Illinois', 'IL'], ['Indiana', 'IN'], ['Iowa', 'IA'], ['Kansas', 'KS'],
  ['Kentucky', 'KY'], ['Louisiana', 'LA'], ['Maine', 'ME'], ['Maryland', 'MD'], ['Massachusetts', 'MA'],
  ['Michigan', 'MI'], ['Minnesota', 'MN'], ['Mississippi', 'MS'], ['Missouri', 'MO'], ['Montana', 'MT'],
  ['Nebraska', 'NE'], ['Nevada', 'NV'], ['New Hampshire', 'NH'], ['New Jersey', 'NJ'], ['New Mexico', 'NM'],
  ['New York', 'NY'], ['North Carolina', 'NC'], ['North Dakota', 'ND'], ['Ohio', 'OH'], ['Oklahoma', 'OK'],
  ['Oregon', 'OR'], ['Pennsylvania', 'PA'], ['Rhode Island', 'RI'], ['South Carolina', 'SC'],
  ['South Dakota', 'SD'], ['Tennessee', 'TN'], ['Texas', 'TX'], ['Utah', 'UT'], ['Vermont', 'VT'],
  ['Virginia', 'VA'], ['Washington', 'WA'], ['West Virginia', 'WV'], ['Wisconsin', 'WI'], ['Wyoming', 'WY'],
];

const NON_US = /\b(canada|canadian|uk|united kingdom|england|london|europe|european|emea|eu\b|germany|berlin|france|paris|spain|portugal|netherlands|amsterdam|ireland|dublin|poland|india|bangalore|bengaluru|apac|australia|sydney|singapore|japan|tokyo|brazil|latam|latin america|mexico|argentina|colombia|philippines|israel|tel aviv)\b/i;
const US = /\b(united states|u\.s\.|usa|us[- ]based|us only|\bus\b|\(us\)|- us\b|americas|north america|anywhere in the us|us remote|remote[,\s-]+us)\b/i;

export function detectRemote(input: {
  location: string | null;
  description: string;
  workplaceHint?: string | null; // e.g. Lever workplaceType, Ashby isRemote
  homeState: string;
  homeStateAbbr: string;
}): { remote: RemoteEligibility; notes: string | null } {
  const loc = input.location ?? '';
  const desc = input.description;
  const hint = (input.workplaceHint ?? '').toLowerCase();
  const home = input.homeState;
  const homeRe = new RegExp(`\\b(${home}|${input.homeStateAbbr})\\b`);

  const exclusion = desc.match(
    new RegExp(
      String.raw`[^.\n]{0,160}(?:(?:not|unable to|cannot|can't|can not)\s+(?:currently\s+|yet\s+)?(?:hire|employ|consider|accept|support)[^.\n]{0,160}\b${home}\b|\b(?:excluding|except(?: for)?|other than|with the exception of)\b[^.\n]{0,100}\b${home}\b|\b${home}\b[^.\n]{0,80}\b(?:not eligible|ineligible|excluded|are not able))`,
      'i',
    ),
  );
  if (exclusion) return { remote: 'remote-restricted', notes: `Posting appears to exclude ${home}: "${exclusion[0].trim().slice(0, 200)}"` };

  const stateList = findStateList(desc);
  const isHybrid = hint.includes('hybrid') || /\bhybrid\b/i.test(loc) || /\b(this (role|position) is|we are|our team is) hybrid\b/i.test(desc) || /\b\d+ days (a|per) week in (the )?office\b/i.test(desc);
  const remoteSignal = hint.includes('remote') || /\bremote\b/i.test(loc) || /\b(fully|100%) remote\b|\bremote[- ](first|friendly|eligible|role|position|opportunity)\b|\bwork from anywhere\b|\bthis (role|position) is remote\b|\bdistributed (team|company)\b/i.test(desc);

  if (isHybrid && !/\bremote\b/i.test(loc)) return { remote: 'hybrid', notes: null };
  if (!remoteSignal) {
    if (hint.includes('on-site') || hint.includes('onsite')) return { remote: 'onsite', notes: loc ? `Location listed as ${loc}` : null };
    // "San Francisco, CA" is an office; "United States" alone says nothing about remote work.
    if (loc && (loc.includes(',') || !US.test(loc))) return { remote: 'onsite', notes: `Location listed as ${loc}` };
    return { remote: 'unknown', notes: loc ? `Location listed as ${loc}, remote not stated` : null };
  }
  if (stateList) {
    if (stateList.includesHome) return { remote: 'us-remote', notes: `${home} is on the eligible state list` };
    return { remote: 'remote-restricted', notes: `Eligible state list does not include ${home}: ${stateList.states.slice(0, 12).join(', ')}` };
  }
  const locUS = US.test(loc) || homeRe.test(loc) || US_STATES.some(([n]) => loc.includes(n));
  const locNonUS = NON_US.test(loc);
  if (locNonUS && !locUS) return { remote: 'remote-non-us', notes: `Remote location: ${loc}` };
  if (locUS) return { remote: 'us-remote', notes: null };
  if (/\bremote(ly)?\b[^.\n]{0,30}\b(within|in|from|across) (the )?(united states|us|u\.s\.)\b|\b(remote|work) (anywhere )?(in|within|from) (the )?(united states|us|u\.s\.)\b|\bus[- ]based\b|\bauthorized to work in the (united states|us|u\.s\.)\b/i.test(desc)) {
    return { remote: 'us-remote', notes: 'Description says remote within the US' };
  }
  if (NON_US.test(desc) && !US.test(desc)) return { remote: 'remote-non-us', notes: 'Description only mentions non-US regions' };
  return { remote: 'remote-unspecified', notes: 'Remote, but the eligible region is not stated' };
}

function findStateList(desc: string): { states: string[]; includesHome: boolean } | null {
  const sentences = desc.split(/(?<=[.!?\n])/);
  for (const s of sentences) {
    if (!/\b(states?|locations?|reside|residents?|located in|hire in|eligible)\b/i.test(s)) continue;
    const found = US_STATES.filter(([name]) => new RegExp(`\\b${name}\\b`).test(s)).map(([n]) => n);
    if (found.length >= 3 && /\b(only|following|currently (hire|hiring|able)|eligible|can (hire|employ)|must (reside|live|be located))\b/i.test(s)) {
      // A sentence that lists states we cannot hire in is an exclusion list, handled above.
      if (/\b(not|unable|cannot|can't|except|excluding)\b/i.test(s)) continue;
      return { states: found, includesHome: found.includes('Colorado') };
    }
  }
  return null;
}

// ---------------------------------------------------------------- employment type and seniority

export function detectEmploymentType(hint: string | null | undefined, text: string): string | null {
  const h = (hint ?? '').toLowerCase();
  if (/full[\s_-]?time|fulltime/.test(h)) return 'full-time';
  if (/part[\s_-]?time/.test(h)) return 'part-time';
  if (/contract|temporary|temp\b|freelance/.test(h)) return 'contract';
  if (/intern/.test(h)) return 'internship';
  if (/\b(contract(-to-hire)? (role|position)|this is a contract|1099|w-?2 contract|temporary position)\b/i.test(text)) return 'contract';
  if (/\bpart[- ]time\b/i.test(text) && !/\bfull[- ]time\b/i.test(text)) return 'part-time';
  if (/\bfull[- ]time\b/i.test(text)) return 'full-time';
  return null;
}

export function detectSeniority(title: string): string {
  const t = title.toLowerCase();
  if (/\b(intern|internship|apprentice)\b/.test(t)) return 'intern';
  if (/\b(vp|vice president|director|head of)\b/.test(t)) return 'executive';
  if (/\bmanager\b/.test(t) && !/\bproduct manager\b/.test(t)) return 'manager';
  if (/\b(principal|distinguished|fellow)\b/.test(t)) return 'principal';
  if (/\bstaff\b/.test(t)) return 'staff';
  if (/\b(lead|tech lead)\b/.test(t)) return 'lead';
  if (/\b(senior|sr\.?|iii|level 3|l3)\b/.test(t)) return 'senior';
  if (/\b(junior|jr\.?|entry|associate|new grad|graduate|level 1|\bi\b)\b/.test(t) && !/\bii\b/.test(t)) return 'junior';
  return 'mid';
}

// ---------------------------------------------------------------- skills

/** Canonical skill name -> pattern. Shared by job parsing and candidate matching. */
export const SKILL_PATTERNS: Record<string, RegExp> = {
  TypeScript: /\btypescript\b|\bts\b(?=[\s,/)])/i,
  JavaScript: /\bjavascript\b|\becmascript\b|\bes6\b/i,
  React: /\breact(\.js|js)?\b(?! native)/i,
  'React Native': /\breact native\b/i,
  'Next.js': /\bnext\.?js\b/i,
  Vue: /\bvue(\.js|js)?\b/i,
  Nuxt: /\bnuxt(\.js|js)?\b/i,
  Angular: /\bangular\b/i,
  Svelte: /\bsvelte(kit)?\b/i,
  'Node.js': /\bnode(\.js|js)?\b/i,
  Express: /\bexpress(\.js|js)?\b/i,
  HTML: /\bhtml5?\b/i,
  CSS: /\bcss3?\b|\bsass\b|\bscss\b/i,
  Tailwind: /\btailwind\b/i,
  Vite: /\bvite\b/i,
  Webpack: /\bwebpack\b/i,
  GraphQL: /\bgraphql\b/i,
  REST: /\brest(ful)?\b(\s+apis?)?|\bapi design\b/i,
  AWS: /\baws\b|\bamazon web services\b|\blambda\b|\bdynamodb\b|\bs3\b/i,
  GCP: /\bgcp\b|\bgoogle cloud\b/i,
  Azure: /\bazure\b/i,
  Terraform: /\bterraform\b/i,
  Docker: /\bdocker\b|\bcontainers?\b/i,
  Kubernetes: /\bkubernetes\b|\bk8s\b/i,
  'CI/CD': /\bci\/cd\b|\bcontinuous (integration|delivery|deployment)\b|\bgithub actions\b/i,
  'GitHub Actions': /\bgithub actions\b/i,
  Observability: /\bobservability\b|\bdatadog\b|\bgrafana\b|\bopentelemetry\b|\bmonitoring\b/i,
  Performance: /\bperformance (optimization|tuning|engineering)\b|\bweb vitals\b|\blatency\b/i,
  Caching: /\bcach(e|ing)\b|\bcdn\b|\bedge\b/i,
  'Distributed systems': /\bdistributed (systems|applications)\b/i,
  Accessibility: /\baccessib(le|ility)\b|\ba11y\b|\bwcag\b|\baria\b/i,
  Localization: /\blocali[sz]ation\b|\binternationali[sz]ation\b|\bi18n\b|\bl10n\b/i,
  Testing: /\b(unit|integration|e2e|end-to-end) test(s|ing)?\b|\bjest\b|\bvitest\b|\bcypress\b|\bplaywright\b/i,
  Phaser: /\bphaser\b/i,
  Electron: /\belectron\b/i,
  'Game development': /\bgame (dev|development|engine|design)\b|\bgameplay\b/i,
  Unity: /\bunity\b(?! of)/i,
  Unreal: /\bunreal\b/i,
  'C#': /\bc#|\bc sharp\b/i,
  'C++': /\bc\+\+/i,
  WebGL: /\bwebgl\b|\bthree\.?js\b|\bwebgpu\b|\bcanvas\b/i,
  Python: /\bpython\b|\bdjango\b|\bflask\b|\bfastapi\b/i,
  Go: /\bgolang\b|\bgo\b(?= (?:services|backend|microservices|language|,))/i,
  Ruby: /\bruby\b|\brails\b/i,
  Java: /\bjava\b(?!script)/i,
  Kotlin: /\bkotlin\b/i,
  Swift: /\bswift\b(?!ly)/i,
  Rust: /\brust\b/i,
  PHP: /\bphp\b|\blaravel\b/i,
  SQL: /\bsql\b|\bpostgres(ql)?\b|\bmysql\b/i,
  Leaflet: /\bleaflet\b|\bmapbox\b|\bmaplibre\b/i,
  'Browser extensions': /\bbrowser extensions?\b|\bchrome extensions?\b/i,
  Figma: /\bfigma\b/i,
  'Design systems': /\bdesign systems?\b|\bcomponent librar(y|ies)\b/i,
  'Machine learning': /\bmachine learning\b|\bml\b(?= (models|engineer|infrastructure))|\bpytorch\b|\btensorflow\b/i,
};

export function findSkills(text: string): string[] {
  return Object.entries(SKILL_PATTERNS).filter(([, re]) => re.test(text)).map(([name]) => name);
}

const PREFERRED_HEADER = /^(#+\s*)?(nice[- ]to[- ]haves?|bonus( points)?|preferred( qualifications| skills)?|pluses|it'?s a plus|extra credit|even better|ideally|good to have)\b/i;
const REQUIRED_HEADER = /^(#+\s*)?(requirements|qualifications|minimum qualifications|basic qualifications|what you('|’)?ll need|what you bring|you have|must[- ]haves?|about you|who you are|what we('|’)?re looking for|skills|you might be a fit)\b/i;
const OTHER_HEADER = /^(#+\s*)?(responsibilities|what you('|’)?ll do|the role|benefits|perks|about (us|the company)|compensation|why join|our values|equal opportunity)\b/i;

/** Splits a description into required and preferred skills using its section headers. */
export function extractSkills(description: string): { required: string[]; preferred: string[] } {
  const lines = description.split('\n');
  let section: 'required' | 'preferred' | 'other' | 'none' = 'none';
  const buckets = { required: [] as string[], preferred: [] as string[], other: [] as string[], none: [] as string[] };
  for (const raw of lines) {
    const line = raw.replace(/^[-*]\s*/, '').trim();
    if (line.length < 90) {
      if (PREFERRED_HEADER.test(line)) section = 'preferred';
      else if (REQUIRED_HEADER.test(line)) section = 'required';
      else if (OTHER_HEADER.test(line)) section = 'other';
    }
    if (section === 'required' && /\b(bonus|nice to have|a plus|preferred)\b/i.test(line)) {
      buckets.preferred.push(line);
      continue;
    }
    buckets[section].push(line);
  }
  const hasSections = buckets.required.length > 0 || buckets.preferred.length > 0;
  const required = findSkills((hasSections ? buckets.required : [...buckets.none, ...buckets.other]).join('\n'));
  const preferred = findSkills(buckets.preferred.join('\n')).filter((s) => !required.includes(s));
  if (hasSections && !required.length) {
    // Headers exist but skills are only mentioned elsewhere (for example under responsibilities).
    required.push(...findSkills([...buckets.none, ...buckets.other].join('\n')).filter((s) => !preferred.includes(s)));
  }
  return { required, preferred };
}

// ---------------------------------------------------------------- industry

const INDUSTRY_KEYWORDS: Record<string, RegExp[]> = {
  edtech: [/\bedtech\b/i, /\beducation(al)?\b/i, /\bstudents?\b/i, /\bteachers?\b/i, /\bclassrooms?\b/i, /\bk-?12\b/i, /\bcurricul(um|a)\b/i, /\blearners?\b/i, /\btutor(ing)?\b/i],
  gaming: [/\bgam(e|es|ing)\b/i, /\bgameplay\b/i, /\bgame studio\b/i, /\binteractive entertainment\b/i, /\bunity\b/i, /\bunreal\b/i],
  outdoor: [/\boutdoors?\b/i, /\bhik(e|ing)\b/i, /\bcamping\b/i, /\btrails?\b/i, /\boutdoor recreation\b/i, /\bbackcountry\b/i, /\bski(ing)?\b/i, /\bhunt(ing|ers)\b/i, /\bclimb(ing)?\b/i],
  geospatial: [/\bgeospatial\b/i, /\bmapping\b/i, /\bmaps\b/i, /\bgis\b/i, /\bsatellite imagery\b/i, /\blocation data\b/i],
  climate: [/\bclimate\b/i, /\bcarbon\b/i, /\bsustainab(le|ility)\b/i, /\bconservation\b/i, /\benvironment(al)?\b/i, /\brenewable\b/i, /\bwildlife\b/i, /\bbiodiversity\b/i],
  science: [/\bscientific\b/i, /\bscientists?\b/i, /\bresearch(ers)?\b/i, /\blab(oratory)?\b/i, /\bbiology\b/i, /\bgenomics\b/i],
  'creative-tools': [/\bcreative tools?\b/i, /\bcreators?\b/i, /\bdesigners\b/i, /\bdesign tools?\b/i, /\banimation\b/i, /\bvideo editing\b/i, /\bmusic\b/i],
  accessibility: [/\bassistive tech(nology)?\b/i, /\bpeople with disabilities\b/i, /\baccessibility (company|platform|products?)\b/i],
  'developer-tools': [/\bdeveloper tools?\b/i, /\bdevtools\b/i, /\bfor developers\b/i, /\bdeveloper experience\b/i, /\bsdks?\b/i, /\bopen[- ]source\b/i],
  'mission-driven': [/\bnon-?profit\b/i, /\bmission[- ]driven\b/i, /\bpublic good\b/i, /\bsocial impact\b/i, /\bb corp\b/i, /\bpublic benefit\b/i],
};

export function inferIndustry(text: string, companyIndustry?: string | null): string | null {
  if (companyIndustry) return companyIndustry;
  let best: string | null = null;
  let bestHits = 0;
  for (const [industry, patterns] of Object.entries(INDUSTRY_KEYWORDS)) {
    const hits = patterns.reduce((n, re) => n + (re.test(text) ? 1 : 0), 0);
    if (hits > bestHits) {
      best = industry;
      bestHits = hits;
    }
  }
  return bestHits >= 2 ? best : null;
}
