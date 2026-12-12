import type { CompanyRecord } from './types.js';

/**
 * Starter registry, weighted toward the preferred industries. Board tokens were not
 * verified live when this list was written: discovery records a "board not found"
 * note on any that 404, so fix or deactivate those in the dashboard.
 */
export const SEED_COMPANIES: { name: string; provider: CompanyRecord['provider']; boardToken: string; industry: string }[] = [
  // Educational technology
  { name: 'Duolingo', provider: 'greenhouse', boardToken: 'duolingo', industry: 'edtech' },
  { name: 'Khan Academy', provider: 'greenhouse', boardToken: 'khanacademy', industry: 'edtech' },
  { name: 'Coursera', provider: 'greenhouse', boardToken: 'coursera', industry: 'edtech' },
  { name: 'Quizlet', provider: 'greenhouse', boardToken: 'quizlet', industry: 'edtech' },
  { name: 'Brilliant', provider: 'ashby', boardToken: 'brilliant', industry: 'edtech' },
  // Gaming and interactive
  { name: 'Riot Games', provider: 'greenhouse', boardToken: 'riotgames', industry: 'gaming' },
  { name: 'Roblox', provider: 'greenhouse', boardToken: 'roblox', industry: 'gaming' },
  { name: 'Discord', provider: 'greenhouse', boardToken: 'discord', industry: 'gaming' },
  // Outdoor, mapping, environment
  { name: 'AllTrails', provider: 'greenhouse', boardToken: 'alltrails', industry: 'outdoor' },
  { name: 'Strava', provider: 'greenhouse', boardToken: 'strava', industry: 'outdoor' },
  { name: 'Watershed', provider: 'greenhouse', boardToken: 'watershed', industry: 'climate' },
  // Creative and developer tools
  { name: 'Figma', provider: 'greenhouse', boardToken: 'figma', industry: 'creative-tools' },
  { name: 'Vercel', provider: 'greenhouse', boardToken: 'vercel', industry: 'developer-tools' },
  { name: 'Netlify', provider: 'greenhouse', boardToken: 'netlify', industry: 'developer-tools' },
  { name: 'GitLab', provider: 'greenhouse', boardToken: 'gitlab', industry: 'developer-tools' },
  { name: 'Linear', provider: 'ashby', boardToken: 'linear', industry: 'developer-tools' },
  { name: 'PostHog', provider: 'ashby', boardToken: 'posthog', industry: 'developer-tools' },
  { name: 'Supabase', provider: 'ashby', boardToken: 'supabase', industry: 'developer-tools' },
  // Mission-driven
  { name: 'Wikimedia Foundation', provider: 'greenhouse', boardToken: 'wikimedia', industry: 'mission-driven' },
  { name: 'Mozilla', provider: 'greenhouse', boardToken: 'mozilla', industry: 'mission-driven' },
];
