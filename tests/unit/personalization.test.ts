import { describe, expect, it } from 'vitest';
import { testProfile } from '../helpers.js';
import { buildCoverLetter, checkMaterial } from '../../src/personalization/cover-letter.js';
import { polishWithOllama } from '../../src/personalization/ollama.js';
import { classifyQuestion, SENSITIVE } from '../../src/applications/answers.js';
import { defaultSettings } from '../../src/config/settings.js';
import { parseCsv } from '../../src/database/csv.js';

const job = { company_name: 'Acme Games', title: 'Gameplay Engineer', industry: 'gaming', requiredSkills: ['TypeScript'], preferredSkills: [] };

describe('cover letters', () => {
  it('uses only verified facts and the right showcase link', () => {
    const p = testProfile();
    const { text, factIds } = buildCoverLetter(p, job, 'game');
    expect(factIds).toContain('game-shipped');
    for (const id of factIds) expect(text).toContain(p.facts.find((f) => f.id === id)!.text);
    expect(text).toContain('https://game.example.com');
    expect(text).toContain('https://example.com');
    expect(checkMaterial(text, p, `${job.title} ${job.company_name}`).errors).toEqual([]);
    expect(text.startsWith('Hi Acme Games team,')).toBe(true);
    expect(text).not.toMatch(/I'm applying|Denver, CO/);
  });
  it('keeps a follow-up sentence with the sentence it depends on', () => {
    const p = testProfile();
    p.facts = [
      { id: 'proj-a', source: 't', tags: ['game'], text: 'I built Example Game in TypeScript.' },
      { id: 'proj-b', source: 't', tags: ['general'], text: 'It has saves.' },
      { id: 'proj-c', source: 't', tags: ['game'], text: 'Its gameplay systems cover crafting.' },
      { id: 'job-a', source: 't', tags: ['frontend'], text: 'At Acme I built web features.' },
      { id: 'job-b', source: 't', tags: ['platform'], text: 'I also supported AWS there.' },
    ];
    const { text } = buildCoverLetter(p, { ...job, title: 'Platform Engineer' }, 'platform');
    expect(text.indexOf('At Acme I built web features.')).toBeGreaterThan(-1);
    expect(text.indexOf('At Acme')).toBeLessThan(text.indexOf('I also supported'));
  });
  it('explains why the role, from the posting and your own interests', () => {
    const p = testProfile();
    const withBlurb = buildCoverLetter(p, { ...job, description: 'About us\nAcme Games makes cozy games for small screens.\nWe are hiring!' }, 'game').text;
    expect(withBlurb).toContain("I'm interested in this role because Acme Games makes cozy games for small screens.");
    expect(withBlurb).toContain("I've been building my own game and want to keep making games.");
    const noBlurb = buildCoverLetter(p, { ...job, description: 'Acme Games is the best studio in the world.' }, 'game').text;
    expect(noBlurb).toContain("because of Acme Games' work in game development.");
    const plain = buildCoverLetter(p, { ...job, industry: null, title: 'Frontend Engineer' }, 'frontend').text;
    expect(plain).toContain('After nearly 6 years as an engineer');
    expect(plain).toContain('this role is built around that');
  });
  it('frames frontend roles without the game link', () => {
    const { text } = buildCoverLetter(testProfile(), { ...job, title: 'Frontend Engineer', industry: null }, 'frontend');
    expect(text).not.toContain('game.example.com');
  });
  it('flags invented numbers and em dashes', () => {
    const r = checkMaterial('I grew revenue 300% — quickly.', testProfile());
    expect(r.errors.join(' ')).toMatch(/300%/);
    expect(r.errors.join(' ')).toMatch(/em dash/);
  });
});

describe('optional Ollama polish', () => {
  const draft = buildCoverLetter(testProfile(), job, 'game').text;
  const on = () => ({ ...defaultSettings(), ollama: { enabled: true, url: 'http://127.0.0.1:11434', model: 'x' } });
  const reply = (response: string) => (async () => new Response(JSON.stringify({ response }))) as unknown as typeof fetch;

  it('rejects output that adds an unverified number', async () => {
    const r = await polishWithOllama(draft, testProfile(), job, on(), reply(`${draft}\nI led a team of 40.`));
    expect(r.used).toBe(false);
    expect(r.text).toBe(draft);
  });
  it('refuses a non-local Ollama URL', async () => {
    const s = { ...on(), ollama: { enabled: true, url: 'https://ollama.example.com', model: 'x' } };
    expect((await polishWithOllama(draft, testProfile(), job, s, reply(draft))).used).toBe(false);
  });
  it('accepts a clean rewrite', async () => {
    expect((await polishWithOllama(draft, testProfile(), job, on(), reply(draft.replace('Hi Acme Games team', 'Hello Acme Games team')))).used).toBe(true);
  });
});

describe('question safety', () => {
  it.each([
    ['Are you legally authorized to work in the United States?', 'work_authorization'],
    ['Will you now or in the future require sponsorship for employment visa status?', 'sponsorship'],
    ['Do you have a disability?', 'disability'],
    ['Gender', 'demographic'],
    ['Are you a protected veteran?', 'veteran'],
    ['Have you ever been convicted of a felony?', 'criminal'],
    ['Do you hold an active security clearance?', 'clearance'],
    ['Are you willing to undergo a background check?', 'background_check'],
    ['I certify that the information provided is true and complete', 'legal'],
    ['What are your salary expectations?', 'salary'],
    ['How did you hear about us?', 'personal'],
  ])('treats "%s" as sensitive (%s)', (label, cat) => {
    const c = classifyQuestion(label);
    expect(c).toBe(cat);
    expect(SENSITIVE).toContain(c);
  });
  it.each([
    ['LinkedIn Profile', 'linkedin'], ['Website', 'portfolio'], ['GitHub URL', 'github'], ['Phone', 'phone'], ['Why do you want to work here?', 'freeform'],
  ])('recognizes "%s"', (label, cat) => expect(classifyQuestion(label)).toBe(cat));
});

describe('csv', () => {
  it('parses quoted fields', () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"']]);
  });
});
