import {date, db, noStore} from '../lib/bank.js';
import {accessToken, allowlistedUser, isSameOriginJSON, statementEditConfig, validatedBody} from '../lib/statement-edit-auth.js';

const MAX_LENGTH = 6080;
const monthPattern = /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/;

const guardedDB = (path,options={}) => db(path,{...options,redirect:'error',signal:AbortSignal.timeout(7000)});

export function parseKey(key) {
  if (typeof key !== 'string' || key.length > MAX_LENGTH) return null;
  let tuple;
  try { tuple = JSON.parse(key); } catch { return null; }
  if (!Array.isArray(tuple) || tuple.length !== 4 || JSON.stringify(tuple) !== key) return null;
  const [spent_on, type, amount_yen, description] = tuple;
  if (!date(spent_on) || spent_on.startsWith('0000') || !['income','expense'].includes(type) ||
    !Number.isSafeInteger(amount_yen) || amount_yen < 1 || amount_yen > 1e12 ||
    typeof description !== 'string' || !description.trim() || description.length > 1000 ||
    description.includes('\u0000') || !description.isWellFormed()) return null;
  return {spent_on,type,amount_yen,description};
}

const safeEditText = (value, max, controls) => typeof value === 'string' && value.length <= max &&
  value.isWellFormed() && !controls.test(value);

async function listEdits(month) {
  const from = month + '-01';
  const start = new Date(from + 'T00:00:00Z');
  start.setUTCMonth(start.getUTCMonth()+1, 0);
  const to = start.toISOString().slice(0,10);
  const edits = [];
  const pageSize = 500;
  for (let offset = 0; offset <= 15500; offset += pageSize) {
    const page = await guardedDB('wallet_statement_edits?spent_on=gte.' + from + '&spent_on=lte.' + to +
      '&select=spent_on,statement_type,amount_yen,source_description,display_name,memo&order=spent_on.asc,key_hash.asc,statement_type.asc,amount_yen.asc&limit=' +
      pageSize + '&offset=' + offset);
    if (!Array.isArray(page) || page.length > pageSize || edits.length + page.length > 15500)
      throw Error('Unexpected edit response');
    for (const row of page) {
      const key = JSON.stringify([row.spent_on,row.statement_type,row.amount_yen,row.source_description]);
      if (!parseKey(key) || typeof row.display_name !== 'string' || typeof row.memo !== 'string')
        throw Error('Unexpected edit row');
      edits.push({key,name:row.display_name,memo:row.memo});
    }
    if (page.length < pageSize) return edits;
  }
  throw Error('Too many edits');
}

export default async function statementEdits(req,res) {
  noStore(res);
  if (!['GET','PUT','DELETE'].includes(req.method)) {
    res.setHeader('Allow','GET, PUT, DELETE');
    return res.status(405).json({error:'Method not allowed'});
  }
  const config = statementEditConfig();
  if (!config) return res.status(503).json({error:'Statement editing unavailable'});
  if (req.method !== 'GET' && !isSameOriginJSON(req,config))
    return res.status(403).json({error:'Invalid origin'});
  try {
    const member = await allowlistedUser(config,accessToken(req));
    if (!member) return res.status(401).json({error:'Sign-in required'});
    if (req.method === 'GET') {
      const month = req.query?.month;
      if (typeof month !== 'string' || !monthPattern.test(month))
        return res.status(400).json({error:'Invalid month'});
      return res.status(200).json({edits:await listEdits(month)});
    }
    const deleting = req.method === 'DELETE';
    const body = validatedBody(req,deleting ? ['key'] : ['key','name','memo'],16384);
    const source = parseKey(body?.key);
    if (!source) return res.status(400).json({error:'Invalid transaction'});
    const started = process.env.BANK_STATEMENT_START_ON;
    if (!date(started)) return res.status(503).json({error:'Statement editing unavailable'});
    if (!deleting && (!safeEditText(body.name,80,/[\u0000-\u001f\u007f]/) ||
        !safeEditText(body.memo,300,/[\u0000-\u0008\u000b-\u001f\u007f]/) ||
        (!body.name.trim() && !body.memo.trim())))
      return res.status(400).json({error:'Invalid edit'});
    const result = await guardedDB('rpc/wallet_change_statement_edit',{ method:'POST',
      body:JSON.stringify({
        p_day:source.spent_on,p_type:source.type,p_amount:source.amount_yen,p_description:source.description,
        p_name:deleting?'':body.name.trim(),p_memo:deleting?'':body.memo.trim(),
        p_delete:deleting
      }) });
    return result === true ? res.status(200).json({ok:true})
      : res.status(409).json({error:'Statement not uniquely available'});
  } catch {
    return res.status(503).json({error:'Statement editing unavailable'});
  }
}
