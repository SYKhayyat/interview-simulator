import { describe, expect, it } from 'vitest';
import { type Account, type PageFetcher, DomainError } from '@isim/core';
import { createNodeSimulator } from '../src/node.ts';
import { HttpPageFetcher, MAX_PAGE_BYTES } from '../src/page-fetcher.ts';

const PAGE = `<html><head><title>Platform Intern</title></head><body><main>
  <h1>Platform Engineering Intern</h1>
  <p>You will debug production issues alongside two engineers, write the tests that catch them,
  and explain tradeoffs to a product manager who does not code. We value people who ask for help early.</p>
</main></body></html>`;

class FakePages implements PageFetcher {
  readonly opened: string[] = [];
  constructor(private readonly page: string | Error = PAGE) {}
  async fetchPage(url: URL): Promise<string> {
    this.opened.push(url.href);
    if (this.page instanceof Error) throw this.page;
    return this.page;
  }
}

function setup(pageFetcher?: PageFetcher, more: Record<string, unknown> = {}) {
  return createNodeSimulator({ env: { LLM_PROVIDER: 'mock', STT_PROVIDER: 'mock' }, overrides: { ...(pageFetcher ? { pageFetcher } : {}), ...more } });
}
async function user(sim: ReturnType<typeof setup>['sim']): Promise<Account> {
  return sim.acceptNotice(await sim.signIn({ subject: 'sub-s', email: 's@example.edu', name: 's' }));
}
const refusal = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return e instanceof DomainError ? `${e.code}: ${e.message}` : String(e); } };

describe('pasting a link instead of the posting', () => {
  it('opens the page and reads the posting from it', async () => {
    const pages = new FakePages();
    const read: string[] = [];
    const extractor = { id: 'spy', promptVersion: 'spy-v1', extract: async (t: string) => { read.push(t); return { roleTitle: 'Platform Intern', competencies: ['Debugging'] }; } };
    const { sim } = setup(pages, { extractor });
    const a = await user(sim);
    const out = await sim.extractCompetencies(a, 'https://jobs.example.com/platform-intern');
    expect(pages.opened).toEqual(['https://jobs.example.com/platform-intern']);
    expect(out).toEqual({ roleTitle: 'Platform Intern', competencies: ['Debugging'] });
    expect(read[0]).toContain('Platform Engineering Intern');
    expect(read[0]).not.toContain('<p>');
  });

  it('refuses a private address without opening it', async () => {
    const pages = new FakePages();
    const { sim } = setup(pages);
    const a = await user(sim);
    expect(await refusal(sim.extractCompetencies(a, 'http://169.254.169.254/latest/meta-data'))).toMatch(/^invalid: That link is not a public web page/);
    expect(pages.opened).toEqual([]);
  });

  it('says to paste the text when the page cannot be opened, or shows no posting', async () => {
    const a1 = setup(new FakePages(new Error('status 999')));
    expect(await refusal(a1.sim.extractCompetencies(await user(a1.sim), 'https://www.linkedin.com/jobs/view/1'))).toMatch(/^invalid: We could not open that link.*paste that instead/);
    const a2 = setup(new FakePages('<html><body><p>Sign in to see this job</p></body></html>'));
    expect(await refusal(a2.sim.extractCompetencies(await user(a2.sim), 'https://www.linkedin.com/jobs/view/1'))).toMatch(/^invalid: That page did not show a posting/);
  });
});

describe('opening a page', () => {
  const signal = new AbortController().signal;
  const html = (body: string, init: ResponseInit = {}) => new Response(body, { status: 200, headers: { 'content-type': 'text/html' }, ...init });

  it('follows a redirect by hand, checking where it goes', async () => {
    const asked: string[] = [];
    const f = (async (u: string) => {
      asked.push(u);
      return u.endsWith('/old') ? new Response(null, { status: 301, headers: { location: '/new' } }) : html('<p>job</p>');
    }) as typeof fetch;
    expect(await new HttpPageFetcher(f).fetchPage(new URL('https://acme.com/old'), signal)).toBe('<p>job</p>');
    expect(asked).toEqual(['https://acme.com/old', 'https://acme.com/new']);
  });

  it('will not be redirected to a private address', async () => {
    const asked: string[] = [];
    const f = (async (u: string) => { asked.push(u); return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } }); }) as typeof fetch;
    await expect(new HttpPageFetcher(f).fetchPage(new URL('https://acme.com/job'), signal)).rejects.toThrow(/refused/);
    expect(asked).toEqual(['https://acme.com/job']);
  });

  it('refuses what is not a page, and stops reading a huge one', async () => {
    const pdf = (async () => new Response('%PDF', { headers: { 'content-type': 'application/pdf' } })) as typeof fetch;
    await expect(new HttpPageFetcher(pdf).fetchPage(new URL('https://acme.com/job.pdf'), signal)).rejects.toThrow(/not a page/);
    const huge = (async () => html('a'.repeat(MAX_PAGE_BYTES + 5000))) as typeof fetch;
    expect((await new HttpPageFetcher(huge).fetchPage(new URL('https://acme.com/job'), signal)).length).toBe(MAX_PAGE_BYTES);
    const gone = (async () => html('nope', { status: 404 })) as typeof fetch;
    await expect(new HttpPageFetcher(gone).fetchPage(new URL('https://acme.com/job'), signal)).rejects.toThrow(/404/);
  });
});
