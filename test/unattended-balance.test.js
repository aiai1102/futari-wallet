import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {extractBalance,runUnattended} from '../scripts/sync-balance-unattended.js';
import {APPROVAL_AUDIENCE} from '../lib/balance-approval.js';
const NAME='V NEOBANK（共有口座）',BANK='ドコモＳＭＴＢネット銀行';
const now=Date.now(),date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
const row=()=>({account_name:NAME,institution_name:BANK,asset_category:'預金',name:'円普通預金',current_value:12345});
const snap=()=>({source:'money_forward_me',currency:'JPY',retrieved_at:new Date(now).toISOString(),holdings:[row()]});
const policy={enabled:true,mode:'save',account_name:NAME,institution_name:BANK,api_url:APPROVAL_AUDIENCE};
const pair=generateKeyPairSync('ed25519'),privateKey=pair.privateKey.export({type:'pkcs8',format:'pem'}),token='fictional-api-token-'.repeat(3);
test('extracts exactly the intended deposit and preserves zero',()=>{
 assert.equal(extractBalance(snap(),now).balance_yen,12345);
 const s=snap();s.holdings.push({...row(),account_name:'other'});assert.equal(extractBalance(s,now).balance_yen,12345);
 s.holdings[0].current_value=0;assert.equal(extractBalance(s,now).balance_yen,0);
});
test('missing, duplicate, mismatched, invalid or stale ME responses never produce a signing payload',()=>{
 const values=[{...snap(),holdings:[]},{...snap(),holdings:[row(),row()]},{...snap(),holdings:[{...row(),institution_name:'other'}]},{...snap(),holdings:[{...row(),current_value:NaN}]},{...snap(),retrieved_at:new Date(now-301000).toISOString()},{...snap(),source:'manual'}];
 for(const value of values)assert.throws(()=>extractBalance(value,now));
});
test('standing policy required; failures never send requests',async()=>{
 let calls=0;const fetchAPI=()=>{calls++;throw Error('must not fetch')};
 for(const value of [{...policy,enabled:false},{...policy,api_url:'https://evil.invalid'},{...policy,mode:'other'}])await assert.rejects(()=>runUnattended({snapshot:snap(),policy:value,privateKey,token,fetchAPI,now}));
 await assert.rejects(()=>runUnattended({snapshot:{...snap(),holdings:[]},policy,privateKey,token,fetchAPI,now}));assert.equal(calls,0);
});
test('unattended save uses existing signature and verifies the public read response',async()=>{
 let calls=0;
 const result=await runUnattended({snapshot:snap(),policy,privateKey,token,now,fetchAPI:async(url,opts)=>{
  calls++;
  if(calls===1){assert.equal(url,APPROVAL_AUDIENCE);assert.ok(opts.headers['x-wallet-approval']);assert.equal(opts.redirect,'error');return {ok:true,json:async()=>({success:true,updated:true})};}
  assert.match(url,/mode=balance/);return {ok:true,json:async()=>({account_name:NAME,balance:{balance_yen:12345,queried_on:date}})};
 }});
 assert.equal(result.status,'saved_verified');assert.equal(calls,2);assert.equal(JSON.stringify(result).includes(token),false);assert.equal('balance_yen' in result,false);
});
test('duplicate-day skip is verified; bad readback/API failure are not successes',async()=>{
 const skipped=await runUnattended({snapshot:snap(),policy,privateKey,token,now,fetchAPI:async url=>({ok:true,json:async()=>url===APPROVAL_AUDIENCE?{success:true,updated:false}:{account_name:NAME,balance:{balance_yen:999,queried_on:date}}})});
 assert.equal(skipped.status,'same_or_older_day_skipped');assert.equal(skipped.write_executed,false);
 await assert.rejects(()=>runUnattended({snapshot:snap(),policy,privateKey,token,now,fetchAPI:async url=>({ok:true,json:async()=>url===APPROVAL_AUDIENCE?{success:true,updated:true}:{account_name:NAME,balance:{balance_yen:999,queried_on:date}}})}),/READBACK_MISMATCH/);
 await assert.rejects(()=>runUnattended({snapshot:snap(),policy,privateKey,token,now,fetchAPI:async()=>({ok:false,status:503})}),/SIGNED_API_FAILED/);
});
test('PostgreSQL guard accepts same-day changes, skips identical repeats and older days, and leaves manual tables unchanged',async()=>{
 const db=new PGlite();try{
  await db.exec("create role anon;create role authenticated;create role service_role;create table wallet_budgets(id int primary key,amount int);insert into wallet_budgets values(1,500);");
  await db.exec(readFileSync(new URL('../supabase/migrations/202611150002_wallet_bank_balance_only.sql',import.meta.url),'utf8'));
  const path=readdirSync(new URL('../supabase/migrations/',import.meta.url)).find(x=>x.endsWith('_wallet_balance_daily_guard.sql'));
  await db.exec(readFileSync(new URL('../supabase/migrations/'+path,import.meta.url),'utf8'));
  await db.exec(readFileSync(new URL('../supabase/migrations/20261117230659_wallet_balance_same_day_changes.sql',import.meta.url),'utf8'));
  async function save(amount,day){return (await db.query('select wallet_sync_bank_balance($1::jsonb) as r',[{account_name:NAME,institution_name:BANK,balance_yen:amount,queried_on:day}])).rows[0].r;}
  assert.equal((await save(12345,'2020-01-14')).updated,true);
  const initial=(await db.query('select balance_yen,synced_at from wallet_bank_balances')).rows[0];
  assert.equal((await save(12345,'2020-01-14')).updated,false);
  const duplicate=(await db.query('select balance_yen,synced_at from wallet_bank_balances')).rows[0];assert.deepEqual(duplicate,initial);
  assert.equal((await save(23456,'2020-01-14')).updated,true);
  const changed=(await db.query('select balance_yen,synced_at from wallet_bank_balances')).rows[0];assert.equal(Number(changed.balance_yen),23456);
  assert.equal((await save(0,'2020-01-13')).updated,false);
  const retained=(await db.query('select balance_yen,synced_at from wallet_bank_balances')).rows[0];assert.deepEqual(retained,changed);
  assert.equal((await save(23456,'2020-01-15')).updated,true);
  assert.equal((await db.query('select count(*)::int as n from wallet_bank_balances')).rows[0].n,1);
  assert.equal((await db.query('select amount from wallet_budgets')).rows[0].amount,500);
 }finally{await db.close();}
});
