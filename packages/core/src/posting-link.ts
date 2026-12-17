// A link pasted in place of a job posting. The server opens the page and reads the
// posting out of it, then treats that text exactly like a pasted one. Pure
// functions only: the fetching itself is a PageFetcher in the adapters.
import { MAX_POSTING_CHARS } from './competencies.ts';

/** The pasted text as a link, when it is one http(s) address and nothing else. */
export function postingLink(text: string): URL | null {
  const t = text.trim();
  if (!t || /\s/.test(t) || t.length > 2000) return null;
  // People paste "www.example.com/jobs/1" as often as a full address.
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : /^www\./i.test(t) ? `https://${t}` : null;
  if (!withScheme) return null;
  let url: URL;
  try { url = new URL(withScheme); } catch { return null; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname.includes('.') && !url.hostname.startsWith('[')) return null;
  return url;
}

/**
 * True when the server must not open this address: not http(s), a port other
 * than the usual ones, credentials in it, or a host that is not on the public
 * internet (localhost, a private or link-local address, an internal name).
 */
export function blockedLink(url: URL): boolean {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
  if (url.port && url.port !== '80' && url.port !== '443') return true;
  if (url.username || url.password) return true;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host.includes('.') && !host.startsWith('[')) return true;
  if (host === 'localhost' || /\.(localhost|local|internal|lan|home|corp|intranet)$/.test(host)) return true;
  if (host.startsWith('[')) return true; // IPv6 literals: none is a job board
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  // Numbers a browser would read as an address (0x7f.1, 2130706433) are refused too.
  return /^[\d.]+$/.test(host) || /^0x/i.test(host) || /\.0x[0-9a-f]+/i.test(host);
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”',
  ndash: '–', mdash: '—', hellip: '…', bull: '•', middot: '·', copy: '©', reg: '®', trade: '™', euro: '€', pound: '£',
};

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** HTML as readable text: blocks become lines, list items keep a dash, tags go. */
export function htmlToText(html: string): string {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div|section|article|ul|ol|h[1-6]|tr|table|blockquote|dd|dt|dl|main)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decode(text)
    .split('\n').map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim()).filter(Boolean)
    .join('\n');
}

/** Strings, or objects with a `name`, from a JSON-LD value. */
function names(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.flatMap(names);
  if (v && typeof v === 'object' && typeof (v as { name?: unknown }).name === 'string') return [(v as { name: string }).name];
  return [];
}

function isJobPosting(v: Record<string, unknown>): boolean {
  const t = v['@type'];
  return t === 'JobPosting' || (Array.isArray(t) && t.includes('JobPosting'));
}

/** Every JSON-LD object in the page that says it is a JobPosting. */
function jobPostings(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 6 || !v || typeof v !== 'object') return;
    if (Array.isArray(v)) { v.forEach((x) => walk(x, depth + 1)); return; }
    const o = v as Record<string, unknown>;
    if (isJobPosting(o)) out.push(o);
    else if (Array.isArray(o['@graph'])) walk(o['@graph'], depth + 1);
  };
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    try { walk(JSON.parse(m[1]!.trim()), 0); } catch { /* a broken block is skipped */ }
  }
  return out;
}

/** Text that JSON-LD often holds as escaped HTML. */
function richText(v: unknown): string {
  if (typeof v !== 'string') return '';
  return htmlToText(decode(v));
}

/** Cut at the posting limit, on a line or word break. */
function clip(text: string): string {
  if (text.length <= MAX_POSTING_CHARS) return text;
  const cut = text.slice(0, MAX_POSTING_CHARS);
  const at = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf(' '));
  return (at > MAX_POSTING_CHARS * 0.8 ? cut.slice(0, at) : cut).trimEnd();
}

/**
 * The job posting in a page, as text for the extractor. A page that marks its
 * posting up (most job boards do, for search engines) gives exactly that;
 * otherwise the page's main text, without its scripts, menus and footer.
 */
export function postingFromHtml(html: string): string {
  const job = jobPostings(html)[0];
  if (job) {
    const lines = [
      ...names(job.title).slice(0, 1),
      ...names(job.hiringOrganization).slice(0, 1).map((n) => `Company: ${n}`),
      richText(job.description),
      ...(['responsibilities', 'qualifications', 'skills', 'experienceRequirements', 'educationRequirements'] as const)
        .map((k) => richText(typeof job[k] === 'string' ? job[k] : names(job[k]).join(', '))),
    ].map((l) => l.trim()).filter(Boolean);
    const text = lines.join('\n');
    if (text.length > 100) return clip(text);
  }
  const main = html.match(/<main\b[\s\S]*?<\/main\s*>/i)?.[0] ?? html.match(/<body\b[\s\S]*<\/body\s*>/i)?.[0] ?? html;
  const title = htmlToText(html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1] ?? '');
  const body = htmlToText(main.replace(/<(nav|header|footer|aside|form|button|select)\b[\s\S]*?<\/\1\s*>/gi, ' '));
  return clip([title, body].filter(Boolean).join('\n'));
}
