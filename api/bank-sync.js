import {verifyApproval} from '../lib/balance-approval.js';
import { authorized, validate, validateBalance, db, noStore } from '../lib/bank.js';
export default async function handler(req,res) {
  noStore(res);
  if (req.method !== 'POST') {res.setHeader('Allow','POST'); return res.status(405).json({error:'Method not allowed'});}
  if (!authorized(req)) return res.status(401).json({error:'Unauthorized'});
  let payload;
  try {
    if (!String(req.headers['content-type'] || '').startsWith('application/json') || Buffer.byteLength(JSON.stringify(req.body) || '') > 300000) throw new Error();
    payload = ['balance','balance-check'].includes(req.body?.mode) ? validateBalance({...req.body,mode:'balance'}) : validate(req.body);
  } catch {return res.status(400).json({error:'Invalid sync data'});}
  if (!verifyApproval(req,payload)) return res.status(403).json({error:'Administrator approval required'});
  if (req.body?.mode === 'balance-check') {
    try {await db('wallet_bank_balances?account_key=eq.v_neobank_shared&select=account_key&limit=1');return res.status(200).json({success:true,dry_run:true,approval_verified:true,write_executed:false});}
    catch {return res.status(503).json({error:'Balance storage unavailable'});}
  }
  try {return res.status(200).json(await db(req.body?.mode === 'balance' ? 'rpc/wallet_sync_bank_balance' : 'rpc/wallet_sync_bank',{method:'POST',body:JSON.stringify({payload})}));}
  catch(e) {return res.status(e.conflict ? 409 : 503).json({error:e.conflict ? 'Conflicting import: review duplicate candidates or reused IDs' : 'Sync unavailable; retry with the same sync_id'});}
}
