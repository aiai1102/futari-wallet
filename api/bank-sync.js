import { previewResponse } from '../lib/preview-data.js';
import {verifyApproval} from '../lib/balance-approval.js';
import { authorized, validate, validateBalance, date, db, noStore } from '../lib/bank.js';
import {validateStatements} from '../lib/statements.js';
export default async function handler(req,res) {
  if (previewResponse(req, res, 'sync')) return;
  noStore(res);
  if (req.method !== 'POST') {res.setHeader('Allow','POST'); return res.status(405).json({error:'Method not allowed'});}
  if (!authorized(req)) return res.status(401).json({error:'Unauthorized'});
  let payload;
  try {
    if (!String(req.headers['content-type'] || '').startsWith('application/json') || Buffer.byteLength(JSON.stringify(req.body) || '') > (req.body?.mode==='statements'?1500000:300000)) throw new Error();
    if(req.body?.mode==='statements'){
      const {mode,...input}=req.body;payload=validateStatements(input);
    }else payload = ['balance','balance-check'].includes(req.body?.mode) ? validateBalance({...req.body,mode:'balance'}) : validate(req.body);
  } catch {return res.status(400).json({error:'Invalid sync data'});}
  if (!verifyApproval(req,payload)) return res.status(403).json({error:'Administrator approval required'});
  if(req.body?.mode==='statements'){
    const start=process.env.BANK_STATEMENT_START_ON;
    if(process.env.BANK_STATEMENT_SYNC_ENABLED!=='true')return res.status(503).json({error:'Statement sync disabled',code:'STATEMENTS_DISABLED'});
    if(!date(start)||payload.coverage.from<start)return res.status(400).json({error:'Outside statement start date'});
    try{return res.status(200).json(await db('rpc/wallet_sync_bank_statements',{method:'POST',body:JSON.stringify({payload})}));}
    catch(e){return res.status(e.conflict?409:503).json({error:'Statement sync failed'});}
  }
  if (req.body?.mode === 'balance-check') {
    try {await db('wallet_bank_balances?account_key=eq.v_neobank_shared&select=account_key&limit=1');return res.status(200).json({success:true,dry_run:true,approval_verified:true,write_executed:false});}
    catch {return res.status(503).json({error:'Balance storage unavailable'});}
  }
  try {return res.status(200).json(await db(req.body?.mode === 'balance' ? 'rpc/wallet_sync_bank_balance' : 'rpc/wallet_sync_bank',{method:'POST',body:JSON.stringify({payload})}));}
  catch(e) {return res.status(e.conflict ? 409 : 503).json({error:e.conflict ? 'Conflicting import: review duplicate candidates or reused IDs' : 'Sync unavailable; retry with the same sync_id'});}
}
