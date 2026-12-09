// Identity strategies. Google OAuth in production; "dev" sign-in (type any
// email) only when AUTH_DEV=1, for local runs and automated tests.
export interface Identity { subject: string; email: string; name: string }

export interface GoogleConfig { clientId: string; clientSecret: string }

export function googleAuthUrl(cfg: GoogleConfig, redirectUri: string, state: string): string {
  const q = new URLSearchParams({
    client_id: cfg.clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile',
    state, prompt: 'select_account', access_type: 'online',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

/**
 * Trades the code for an ID token. The token comes straight from Google over
 * TLS, so (per OpenID Connect 3.1.3.7) its claims can be read without
 * checking the signature; we still check audience, issuer and expiry.
 */
export async function googleIdentity(cfg: GoogleConfig, redirectUri: string, code: string, f: typeof fetch = fetch): Promise<Identity> {
  const res = await f('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' }),
  });
  if (!res.ok) throw new Error(`Google token exchange failed (${res.status})`);
  const { id_token } = (await res.json()) as { id_token?: string };
  if (!id_token) throw new Error('Google returned no ID token');
  const payload = id_token.split('.')[1] ?? '';
  const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(payload.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)))) as {
    sub: string; email?: string; email_verified?: boolean; name?: string; aud: string; iss: string; exp: number;
  };
  if (claims.aud !== cfg.clientId) throw new Error('ID token audience mismatch');
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss)) throw new Error('ID token issuer mismatch');
  if (claims.exp * 1000 < Date.now()) throw new Error('ID token expired');
  if (!claims.email || claims.email_verified === false) throw new Error('Google account has no verified email');
  return { subject: `google:${claims.sub}`, email: claims.email.toLowerCase(), name: claims.name ?? claims.email };
}

export function randomToken(bytes = 32): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}
