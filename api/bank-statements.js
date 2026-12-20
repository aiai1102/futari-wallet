import { previewResponse } from '../lib/preview-data.js';
import {ACCOUNT,NAME,SOURCE,db,noStore} from '../lib/bank.js';
import {dayRange,jstDay} from '../lib/statements.js';
export default async function handler(req,res){
  if (previewResponse(req, res, 'statements')) return;
  noStore(res);
  if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'Method not allowed'});}
  const month=req.query?.month;
  if(typeof month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return res.status(400).json({error:'Invalid month'});
  const start=process.env.BANK_STATEMENT_START_ON;
  // Pausing writes must not remove already-counted spending from the budget.
  if(!start)return res.status(200).json({enabled:false,transactions:[],coverage_days:[],start_on:null});
  try{
    dayRange(start,start);
    const from=month+'-01';const end=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).toISOString().slice(0,10);
    const days=await db(`wallet_bank_statement_days?account_key=eq.${ACCOUNT}&spent_on=gte.${from}&spent_on=lte.${end}&select=spent_on,retrieved_at,items&order=spent_on.asc&limit=32`);
    if(days.length>31)throw Error('Unexpected month');
    const transactions=days.flatMap(day=>day.items.map((item,i)=>({id:`me:${day.spent_on}:${i}`,spent_on:day.spent_on,...item,source:SOURCE})));
    const through=end<jstDay()?end:new Date(Date.parse(jstDay()+'T00:00:00Z')-86400000).toISOString().slice(0,10);
    const expectedFrom=from>start?from:start;const covered=new Set(days.map(d=>d.spent_on));
    const missing=expectedFrom<=through?dayRange(expectedFrom,through).filter(day=>!covered.has(day)):[];
    return res.status(200).json({enabled:true,account_name:NAME,source:SOURCE,start_on:start,transactions,coverage_days:days.map(({spent_on,retrieved_at})=>({spent_on,retrieved_at})),missing_days:missing,excludes_transfers:true,me_update_time_known:false});
  }catch{return res.status(503).json({error:'Statements unavailable'});}
}
