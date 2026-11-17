import { createHash, timingSafeEqual } from 'node:crypto';
export const ACCOUNT = 'v_neobank_shared';
export const NAME = 'V NEOBANK（共有口座）';
export const INSTITUTION = 'ドコモＳＭＴＢネット銀行';
export const SOURCE = 'money_forward_me';
export function authorized(req) {
  const secret = process.env.BANK_SYNC_TOKEN;
  if (!secret || secret.length < 32) return false;
  const actual = req.headers.authorization || '';
  const expected = `Bearer ${secret}`;
  return timingSafeEqual(createHash('sha256').update(actual).digest(), createHash('sha256').update(expected).digest());
}
export function date(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
}
const uuid = x => typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
export function validate(input) {
  const fail = () => { throw new Error('Invalid sync data'); };
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail();
  const keys = ['sync_id','account_name','institution_name','observed_on','balance_yen','transactions'];
  if (Object.keys(input).some(k => !keys.includes(k))) fail();
  const today = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  if (!uuid(input.sync_id) || input.account_name !== NAME || input.institution_name !== INSTITUTION ||
      !date(input.observed_on) || input.observed_on > today || !Number.isSafeInteger(input.balance_yen) || Math.abs(input.balance_yen) > 1e12 ||
      !Array.isArray(input.transactions) || input.transactions.length > 500) fail();
  const ids = new Set();
  const transactions = input.transactions.map(t => {
    if (!t || Object.keys(t).some(k => !['source_fingerprint','spent_on','description','amount_yen','type','confirmed_distinct'].includes(k)) ||
      !uuid(t.source_fingerprint) || ids.has(t.source_fingerprint) || !date(t.spent_on) || t.spent_on > input.observed_on ||
      typeof t.description !== 'string' || !t.description.trim() || t.description.length > 200 ||
      !Number.isSafeInteger(t.amount_yen) || t.amount_yen <= 0 || t.amount_yen > 1e12 || !['income','expense'].includes(t.type) ||
      (t.confirmed_distinct !== undefined && typeof t.confirmed_distinct !== 'boolean')) fail();
    ids.add(t.source_fingerprint);
    return {...t, description:t.description.trim(), confirmed_distinct:t.confirmed_distinct === true};
  });
  return {...input, transactions};
}
export async function db(path, options = {}) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Not configured');
  const result = await fetch(`${url}/rest/v1/${path}`, {...options, headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json',...options.headers},cache:'no-store'});
  if (!result.ok) {
    const error = new Error('Database request failed');
    if (result.status === 409) error.conflict = true;
    throw error;
  }
  return result.json();
}
export function noStore(res) { res.setHeader('Cache-Control','private, no-store'); res.setHeader('X-Content-Type-Options','nosniff'); }

// queried_on is the ChatGPT/ME inquiry date, never the bank's update timestamp.
export function validateBalance(input) {
  const allowed=['mode','account_name','institution_name','balance_yen','queried_on'];
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  if (!input || Array.isArray(input) || Object.keys(input).some(k=>!allowed.includes(k)) ||
      input.mode!=='balance' || input.account_name!==NAME || input.institution_name!==INSTITUTION ||
      !Number.isSafeInteger(input.balance_yen) || Math.abs(input.balance_yen)>1e12 || !date(input.queried_on) || input.queried_on>today) throw new Error('Invalid balance');
  const {mode,...payload}=input;
  return payload;
}
