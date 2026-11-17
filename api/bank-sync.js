import { authorized, validate, validateBalance, db, noStore } from '../lib/bank.js';
export default async function handler(req,res) {
  noStore(res);
  if (req.method !== 'POST') {res.setHeader('Allow','POST'); return res.status(405).json({error:'Method not allowed'});}
  if (!authorized(req)) return res.status(401).json({error:'Unauthorized'});
  let payload;
  try {
    if (!String(req.headers['content-type'] || '').startsWith('application/json') || Buffer.byteLength(JSON.stringify(req.body) || '') > 300000) throw new Error();
    payload = req.body?.mode === 'balance' ? validateBalance(req.body) : validate(req.body);
  } catch {return res.status(400).json({error:'Invalid sync data'});}
  try {return res.status(200).json(await db(req.body?.mode === 'balance' ? 'rpc/wallet_sync_bank_balance' : 'rpc/wallet_sync_bank',{method:'POST',body:JSON.stringify({payload})}));}
  catch(e) {return res.status(e.conflict ? 409 : 503).json({error:e.conflict ? 'Conflicting import: review duplicate candidates or reused IDs' : 'Sync unavailable; retry with the same sync_id'});}
}
