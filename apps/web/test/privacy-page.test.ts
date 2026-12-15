// The privacy page is a promise, so it is checked against the code rather than
// proofread. Each assertion below is a fact that was wrong once, or a number
// that lives in one other file and must not drift from it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const page = read('../public/privacy.html');
const server = read('../../../apps/server/src/app.ts');
const wrangler = read('../../../apps/server/wrangler.toml');

describe('privacy.html', () => {
  it('names every service that can receive an interview', () => {
    // Deepgram transcribes and speaks; OpenRouter runs every model (wrangler.toml).
    expect(page).toContain('Deepgram');
    expect(page).toContain('OpenRouter');
    // The eval screen's audio analyzer sends recordings to this model.
    expect(wrangler).toMatch(/^EVAL_AUDIO_MODEL = "google\/gemini/m);
    expect(page).toContain('Google Gemini');
  });

  it('does not claim a training opt-out, because none is sent', () => {
    expect(page).toContain('may keep it and use it to improve their own models');
    expect(page).not.toMatch(/mip_opt_out|data_collection/);
  });

  it('says the user can delete, instead of only asking the operator', () => {
    expect(page).toContain('Delete permanently');
    expect(page).toContain('Delete all my data');
  });

  it('counts questions per day, not interviews, matching DAILY_QUESTIONS', () => {
    const limit = /^DAILY_QUESTIONS = "(\d+)"$/m.exec(wrangler)?.[1];
    expect(limit).toBeTruthy();
    expect(page).toContain(`${limit} main questions a day`);
  });

  it('states the same log retention the server purges on', () => {
    const days = /const RETENTION_DAYS = (\d+);/.exec(server)?.[1];
    expect(days).toBeTruthy();
    expect(page).toContain(`after ${days} days`);
  });
});
