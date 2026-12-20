const COOKIE = '__Host-wallet-statement-edit';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const normalizeEmail = value => typeof value === 'string' && value.length <= 254 &&
  EMAIL.test(value.trim()) ? value.trim().toLowerCase() : null;

export const normalizeUsername = value => typeof value === 'string' && value.length <= 128 &&
  /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(value.trim()) ? value.trim().toLowerCase() : null;

export function statementEditConfig() {
  if (process.env.VERCEL_ENV !== 'production') return null;
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, WALLET_AUTH_ANON_KEY, WALLET_AUTH_ORIGIN, WALLET_AUTH_MEMBERS } = process.env;
  if (!SUPABASE_SERVICE_ROLE_KEY || !WALLET_AUTH_ANON_KEY || WALLET_AUTH_ANON_KEY === SUPABASE_SERVICE_ROLE_KEY) return null;
  try {
    const origin = new URL(WALLET_AUTH_ORIGIN);
    const supabase = new URL(SUPABASE_URL);
    if (origin.origin !== WALLET_AUTH_ORIGIN || supabase.origin !== SUPABASE_URL ||
        origin.protocol !== 'https:' || supabase.protocol !== 'https:') return null;
    const value = JSON.parse(WALLET_AUTH_MEMBERS);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const pairs = Object.entries(value);
    if (pairs.length !== 2) return null;
    const members = new Map();
    const usernames = new Map();
    for (const [name, record] of pairs) {
      const username = normalizeUsername(name);
      if (!username || !record || Object.keys(record).length !== 2 ||
          !Object.hasOwn(record,'id') || !Object.hasOwn(record,'email') ||
          typeof record.id !== 'string' || !UUID.test(record.id)) return null;
      const id = record.id.toLowerCase();
      const email = normalizeEmail(record.email);
      if (email !== username + '@memory-map.app' || members.has(id) || usernames.has(username)) return null;
      members.set(id,email);
      usernames.set(username,{id,email});
    }
    return {origin:origin.origin,authUrl:supabase.origin+'/auth/v1',authKey:WALLET_AUTH_ANON_KEY,members,usernames};
  } catch { return null; }
}

export function isSameOriginJSON(req, config) {
  return req.headers?.origin === config.origin &&
    (req.headers?.['sec-fetch-site'] === undefined || req.headers['sec-fetch-site'] === 'same-origin') &&
    typeof req.headers?.['content-type'] === 'string' &&
    /^application\/json(?:\s*;|$)/i.test(req.headers['content-type']);
}

export function validatedBody(req, fields, maxBytes) {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).length !== fields.length ||
      fields.some(key => !Object.hasOwn(body, key))) return null;
  return Buffer.byteLength(JSON.stringify(body)) <= maxBytes ? body : null;
}

export function accessToken(req) {
  const raw = req.headers?.cookie;
  if (typeof raw !== 'string' || raw.length > 16384) return null;
  const matches = raw.split(';').map(part => part.trim()).filter(part => part.startsWith(COOKIE + '='));
  const token = matches.length === 1 ? matches[0].slice(COOKIE.length + 1) : '';
  return token.length <= 3000 && JWT.test(token) ? token : null;
}

export function setSessionCookie(res, token = '', seconds = 0) {
  res.setHeader('Set-Cookie', COOKIE + '=' + token +
    '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=' + seconds);
}

export async function authFetch(config, endpoint, { method = 'GET', token, body } = {}) {
  const response = await fetch(config.authUrl + endpoint, {
    method, headers: { apikey: config.authKey, Accept: 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(7000)
  });
  if (response.status >= 500 || response.status === 429) throw Error('Auth unavailable');
  return response.ok ? await response.json() : null;
}

export async function allowlistedUser(config, token) {
  if (typeof token !== 'string' || token.length > 3000 || !JWT.test(token)) return null;
  const user = await authFetch(config, '/user', { token });
  const id = typeof user?.id === 'string' ? user.id.toLowerCase() : '';
  const email = normalizeEmail(user?.email);
  // This wallet flow does not implement MFA. Never downgrade an account's
  // assurance requirements for either login or an existing wallet session.
  const factors = user?.factors;
  if (factors != null && (!Array.isArray(factors) || factors.some(factor => factor?.status !== 'unverified'))) return null;
  return email && user.email_confirmed_at && user.is_anonymous !== true && config.members.get(id) === email
    ? { id, email } : null;
}

export const jwtCandidate = value => typeof value === 'string' && value.length <= 3000 && JWT.test(value);
