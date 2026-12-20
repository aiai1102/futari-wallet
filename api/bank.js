import { previewResponse } from '../lib/preview-data.js';
import { ACCOUNT, NAME, SOURCE, db, noStore } from '../lib/bank.js';
export default async function handler(req,res) {
  if (previewResponse(req, res, 'bank')) return;
  noStore(res);
  if (req.method !== 'GET') {res.setHeader('Allow','GET'); return res.status(405).json({error:'Method not allowed'});}
  try {
    if (req.query?.mode === 'balance') {
      const balances=await db(`wallet_bank_balances?account_key=eq.${ACCOUNT}&select=balance_yen,queried_on,observed_on,synced_at,source&limit=1`);
      return res.status(200).json({account_name:NAME,source:SOURCE,balance:balances[0] || null});
    }
    const before = req.query?.before;
    let cursor = '';
    if (before !== undefined) {
      if (typeof before !== 'string' || !/^\d{4}-\d{2}-\d{2}_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(before)) return res.status(400).json({error:'Invalid cursor'});
      const day = before.slice(0,10), id = before.slice(11);
      cursor = `&or=(spent_on.lt.${day},and(spent_on.eq.${day},id.lt.${id}))`;
    }
    const rows = await db(`wallet_bank_transactions?account_key=eq.${ACCOUNT}&select=id,spent_on,description,amount_yen,type,source&order=spent_on.desc,id.desc&limit=51${cursor}`);
    const transactions = rows.slice(0,50);
    const last = transactions.at(-1);
    const balances = await db(`wallet_bank_balances?account_key=eq.${ACCOUNT}&select=balance_yen,observed_on,synced_at,source&limit=1`);
    return res.status(200).json({account_name:NAME,source:SOURCE,balance:balances[0] || null,transactions,next_before:rows.length > 50 ? `${last.spent_on}_${last.id}` : null,excludes_transfers:true});
  } catch { return res.status(503).json({error:'Bank data unavailable'}); }
}
