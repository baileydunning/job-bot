import fs from 'node:fs';
import path from 'node:path';
import { openDb } from '../src/database/db.js';
import { CandidateProfile } from '../src/candidate/profile.js';
import { defaultSettings } from '../src/config/settings.js';
import type { ProviderContext } from '../src/discovery/types.js';
import { HttpError } from '../src/discovery/http.js';

export const FIXTURES = path.join(import.meta.dirname, 'fixtures');
export const fixture = (name: string) => fs.readFileSync(path.join(FIXTURES, name), 'utf8');

export function memDb() {
  return openDb(':memory:');
}

export function testProfile() {
  return CandidateProfile.parse(JSON.parse(fixture('candidate.json')));
}

export const settings = () => defaultSettings();

/** A provider context that serves fixtures by URL substring instead of the network. */
export function fixtureCtx(routes: Record<string, string>): ProviderContext & { calls: string[] } {
  const calls: string[] = [];
  const lookup = (url: string) => {
    calls.push(url);
    const key = Object.keys(routes).find((k) => url.includes(k));
    if (!key) throw new HttpError(404, url);
    return routes[key]!;
  };
  return {
    calls,
    settings: { homeState: 'Colorado', homeStateAbbr: 'CO' },
    fetchJson: async <T,>(url: string) => JSON.parse(lookup(url)) as T,
    fetchText: async (url: string) => lookup(url),
    log: () => {},
  };
}

export const NOW = Date.parse('2026-12-12T15:00:00Z');
