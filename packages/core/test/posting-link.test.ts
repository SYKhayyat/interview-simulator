import { describe, expect, it } from 'vitest';
import { blockedLink, htmlToText, MAX_POSTING_CHARS, postingFromHtml, postingLink } from '../src/index.ts';

describe('a pasted link to a posting', () => {
  it('is a link only when the whole paste is one http(s) address', () => {
    expect(postingLink('https://boards.greenhouse.io/acme/jobs/123')?.hostname).toBe('boards.greenhouse.io');
    expect(postingLink('  www.acme.com/careers/intern \n')?.href).toBe('https://www.acme.com/careers/intern');
    expect(postingLink('See https://acme.com/jobs/1 for details')).toBeNull();
    expect(postingLink('acme.com/jobs')).toBeNull();
    expect(postingLink('javascript:alert(1)')).toBeNull();
    expect(postingLink('ftp://acme.com/job.txt')).toBeNull();
    expect(postingLink('Software Engineering Intern, summer')).toBeNull();
  });

  it('refuses addresses that are not public web pages', () => {
    const no = ['http://localhost/x', 'http://127.0.0.1/', 'http://10.1.2.3/', 'http://192.168.0.1/', 'http://172.20.0.1/',
      'http://169.254.169.254/latest/meta-data', 'http://[::1]/', 'http://2130706433/', 'http://0x7f.0.0.1/',
      'http://printer.local/', 'http://db.internal/', 'https://acme.com:8443/', 'https://user:pw@acme.com/', 'http://intranet/'];
    for (const u of no) expect(blockedLink(new URL(u)), u).toBe(true);
    for (const u of ['https://jobs.lever.co/acme/1', 'http://8.8.8.8/', 'https://acme.com:443/jobs']) expect(blockedLink(new URL(u)), u).toBe(false);
  });
});

describe('the posting in a page', () => {
  it('takes the JobPosting markup when the page has it', () => {
    const ld = { '@context': 'https://schema.org', '@graph': [{ '@type': 'Organization', name: 'Acme' }, {
      '@type': 'JobPosting', title: 'Data Analyst Intern', hiringOrganization: { name: 'Acme' },
      description: '&lt;p&gt;You will &lt;b&gt;clean data&lt;/b&gt; and present findings.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;SQL&lt;/li&gt;&lt;li&gt;Excel&lt;/li&gt;&lt;/ul&gt;',
      qualifications: 'One year of statistics coursework, and comfort explaining numbers to people who do not work with them every day.',
    }] };
    const html = `<html><head><title>Careers</title><script type="application/ld+json">${JSON.stringify(ld)}</script></head>
      <body><nav>Home Jobs Login</nav><p>Cookie banner</p></body></html>`;
    const text = postingFromHtml(html);
    expect(text).toContain('Data Analyst Intern');
    expect(text).toContain('Company: Acme');
    expect(text).toContain('You will clean data and present findings.');
    expect(text).toContain('- SQL');
    expect(text).toContain('One year of statistics');
    expect(text).not.toContain('Cookie banner');
  });

  it('falls back to the main text, without scripts, menus or footer', () => {
    const html = `<html><head><title>Backend Intern &amp; more</title><style>p{}</style></head><body>
      <header>Acme logo</header><nav><a>Jobs</a></nav>
      <main><h1>Backend Intern</h1><p>Build APIs&nbsp;with&nbsp;Go.</p><script>track()</script><ul><li>Go</li><li>Postgres</li></ul></main>
      <footer>© Acme</footer></body></html>`;
    const text = postingFromHtml(html);
    expect(text.split('\n')).toEqual(['Backend Intern & more', 'Backend Intern', 'Build APIs with Go.', '- Go', '- Postgres']);
  });

  it('is cut at the posting limit', () => {
    const html = `<body><p>${'word '.repeat(5000)}</p></body>`;
    expect(postingFromHtml(html).length).toBeLessThanOrEqual(MAX_POSTING_CHARS);
  });

  it('decodes entities once, and keeps unknown ones as written', () => {
    expect(htmlToText('<p>R&amp;D &#8211; caf&eacute; &#x1F600;</p>')).toBe('R&D – caf&eacute; 😀');
  });
});
