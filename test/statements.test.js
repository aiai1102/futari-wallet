import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {generateKeyPairSync} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {NAME,INSTITUTION} from '../lib/bank.js';
import {extractStatements,validateStatements,jstDay,nextDay} from '../lib/statements.js';
import {buildLedger} from '../lib/statement-ledger.js';
import {signApproval,verifyApproval,APPROVAL_AUDIENCE} from '../lib/balance-approval.js';
import {syncStatements,planStatements} from '../scripts/sync-statements-unattended.js';
import saveAPI from '../api/bank-sync.js';
import readAPI from '../api/bank-statements.js';
const env={...process.env},originalFetch=global.fetch;
afterEach(()=>{process.env={...env};global.fetch=originalFetch;});
const now=Date.now(),retrieved_at=new Date(now).toISOString();
const to=new Date(Date.parse(jstDay(now)+'T00:00:00Z')-86400000).toISOString().slice(0,10);
const from=new Date(Date.parse(to+'T00:00:00Z')-86400000).toISOString().slice(0,10);
const item=()=>({description:'TEST: fictional purchase',amount_yen:1234,type:'expense'});
const meRow=()=>({account:{name:NAME,institution_name:INSTITUTION},date:to,description:item().description,amount:1234,type:'expense'});
const snapshot=()=>({source:'money_forward_me',currency:'JPY',account_name:NAME,institution_name:INSTITUTION,retrieved_at,coverage:{from,to,complete:true},segments:[{from,to,complete:true,transactions:[meRow(),meRow()]}]});
const pair=generateKeyPairSync('ed25519'),privateKey=pair.privateKey.export({format:'pem',type:'pkcs8'});
const token='fictional-token-'.repeat(4);
const policy={enabled:true,account_name:NAME,institution_name:INSTITUTION,api_url:APPROVAL_AUDIENCE,start_on:from};
const response=()=>({setHeader(){},status(n){this.code=n;return this;},json(body){this.body=body;return this;}});
function setup(){Object.assign(process.env,{BANK_SYNC_TOKEN:token,BANK_BALANCE_APPROVAL_PUBLIC_KEY:pair.publicKey.export({format:'der',type:'spki'}).toString('base64'),SUPABASE_URL:'https://fictional-db.invalid',SUPABASE_SERVICE_ROLE_KEY:'fictional-only',BANK_STATEMENT_SYNC_ENABLED:'true',BANK_STATEMENT_START_ON:from});}
test('complete snapshots preserve identical legitimate transactions, empty days and raw descriptions',()=>{
 const p=extractStatements(snapshot(),now);assert.equal(p.days.length,2);assert.deepEqual(p.days[0].items,[]);assert.equal(p.days[1].items.length,2);
 const s=snapshot();s.segments[0].transactions[0].description=' name \n';assert.ok(extractStatements(s,now).days[1].items.some(t=>t.description===' name \n'));
});
test('missing segments, overlap, incomplete/future/stale/other-account/invalid money never produce a payload',()=>{
 const cases=[];
 for(const edit of [s=>s.coverage.complete=false,s=>s.segments=[],s=>s.segments.push(s.segments[0]),s=>s.segments[0].complete=false,s=>s.segments[0].from=to,s=>s.currency='USD',s=>s.retrieved_at=new Date(now-301000).toISOString(),s=>s.segments[0].transactions[0].account.institution_name='other',s=>s.segments[0].transactions[0].amount=1.5,s=>s.segments[0].transactions[0].date=jstDay(now)]){const s=snapshot();edit(s);cases.push(s);}
 for(const s of cases)assert.throws(()=>extractStatements(s,now));
 const p=extractStatements(snapshot(),now);p.coverage.to=jstDay(now);assert.throws(()=>validateStatements(p,now));
});
test('period splitting is equivalent to one complete response; reordered rows canonicalize identically',()=>{
 const a=snapshot(),b=snapshot();b.segments=[{from,to:from,complete:true,transactions:[]},{from:to,to,complete:true,transactions:[...b.segments[0].transactions].reverse()}];
 assert.deepEqual(extractStatements(a,now),extractStatements(b,now));
});
test('bank-only expenses reduce budget, income does not restore it, duplicate real rows both count',()=>{
 const rows=[{id:'a',spent_on:to,...item()},{id:'b',spent_on:to,...item()},{id:'c',spent_on:to,...item(),amount_yen:10000,type:'income'}];
 const l=buildLedger([],rows,to.slice(0,7),from);assert.equal(l.spent,2468);assert.equal(l.income,10000);assert.equal(40000-l.spent,37532);
});
test('manual entries remain intact; only overlap candidates are held, pre-start and other months excluded',()=>{
 const manual=[{id:'m',name:'cash',spent_on:to,type:'expense',price:1234}];const before=structuredClone(manual);
 const rows=[{id:'a',spent_on:to,...item()},{id:'b',spent_on:to,...item(),amount_yen:999}];
 const l=buildLedger(manual,rows,to.slice(0,7),from);assert.equal(l.spent,2233);assert.equal(l.pending,1);assert.deepEqual(manual,before);
 assert.equal(buildLedger([],rows,to.slice(0,7),nextDay(to)).spent,0);
 assert.equal(buildLedger([],rows,'2000-01',from).spent,0);
});
test('statement signature cannot be reused as balance/legacy save; API rejects token-only, disabled, and tampered requests',async()=>{
 setup();const p=extractStatements(snapshot(),now);const headers={authorization:'Bearer '+token,'content-type':'application/json',...signApproval(p,privateKey,undefined,'statements-save')};
 assert.equal(verifyApproval({headers,body:{mode:'statements'}},p),true);assert.equal(verifyApproval({headers,body:{mode:'balance'}},p),false);
 let calls=0;global.fetch=async()=>{calls++;return {ok:true,json:async()=>({success:true,accepted_days:2,changed_days:2,stale_days:0})};};
 const req={method:'POST',headers,body:{mode:'statements',...p}};
 const missing=response();await saveAPI({...req,headers:{authorization:'Bearer '+token,'content-type':'application/json'}},missing);assert.equal(missing.code,403);
 process.env.BANK_STATEMENT_SYNC_ENABLED='false';const disabled=response();await saveAPI(req,disabled);assert.equal(disabled.body.code,'STATEMENTS_DISABLED');assert.equal(calls,0);
 process.env.BANK_STATEMENT_SYNC_ENABLED='true';const bad=response();await saveAPI({...req,body:{...req.body,days:req.body.days.map(d=>({...d,items:[]}))}},bad);assert.equal(bad.code,403);
 const good=response();await saveAPI(req,good);assert.equal(good.code,200);assert.equal(calls,1);
});
test('month reader returns every day and row (beyond 50), empty-day coverage and no truncation in budget',async()=>{
 setup();const rows=Array.from({length:100},()=>item());global.fetch=async(url)=>{assert.match(url,/limit=32/);return {ok:true,json:async()=>[{spent_on:to,retrieved_at,items:rows},{spent_on:from,retrieved_at,items:[]}]};};
 const r=response();await readAPI({method:'GET',query:{month:to.slice(0,7)}},r);assert.equal(r.code,200);assert.equal(r.body.transactions.length,100);assert.equal(r.body.coverage_days.length,2);assert.equal(buildLedger([],r.body.transactions,to.slice(0,7),from).spent,123400);
 const invalid=response();await readAPI({method:'GET',query:{month:'2020-01&or=evil'}},invalid);assert.equal(invalid.code,400);
});
test('unconfigured reader preserves old app; pausing writes retains saved data and DB errors are 503',async()=>{
 setup();delete process.env.BANK_STATEMENT_START_ON;global.fetch=()=>{throw Error('must not contact DB');};const off=response();await readAPI({method:'GET',query:{month:to.slice(0,7)}},off);assert.equal(off.code,200);assert.equal(off.body.enabled,false);
 process.env.BANK_STATEMENT_START_ON=from;process.env.BANK_STATEMENT_SYNC_ENABLED='false';
 global.fetch=async()=>({ok:true,json:async()=>[{spent_on:to,retrieved_at,items:[item()]}]});
 const paused=response();await readAPI({method:'GET',query:{month:to.slice(0,7)}},paused);assert.equal(paused.body.transactions.length,1);
 global.fetch=()=>{throw Error('DB unavailable');};const bad=response();await readAPI({method:'GET',query:{month:to.slice(0,7)}},bad);assert.equal(bad.code,503);
});
test('private runner signs and verifies all saved rows; incomplete ME never sends; readback mismatch fails',async()=>{
 const p=extractStatements(snapshot(),now);let calls=0;
 const fetchAPI=async(url,opts)=>{calls++;if(url===APPROVAL_AUDIENCE){assert.ok(opts.headers['x-wallet-approval']);assert.equal(opts.redirect,'error');return {ok:true,json:async()=>({success:true,accepted_days:2,changed_days:2,stale_days:0})};}
 return {ok:true,json:async()=>({enabled:true,account_name:NAME,start_on:from,coverage_days:p.days.map(d=>({spent_on:d.spent_on,retrieved_at})),transactions:p.days.flatMap(d=>d.items.map(i=>({...i,spent_on:d.spent_on})))})};};
 const r=await syncStatements({snapshot:snapshot(),policy,privateKey,token,fetchAPI,now});assert.equal(r.status,'statements_saved_verified');assert.ok(calls>=2);
 const count=calls;await assert.rejects(()=>syncStatements({snapshot:{...snapshot(),coverage:{from,to,complete:false}},policy,privateKey,token,fetchAPI,now}));assert.equal(calls,count);
 await assert.rejects(()=>syncStatements({snapshot:snapshot(),policy,privateKey,token,now,fetchAPI:async(url)=>url===APPROVAL_AUDIENCE?fetchAPI(url,{headers:{'x-wallet-approval':'test'},redirect:'error'}):({ok:true,json:async()=>({enabled:true,account_name:NAME,start_on:from,coverage_days:p.days.map(d=>({spent_on:d.spent_on,retrieved_at})),transactions:[]})})}),/READBACK_MISMATCH/);
});
test('planner covers missing days and rolling correction period without introducing unapproved dates',async()=>{
 const r=await planStatements({policy,now,fetchAPI:async()=>({ok:true,json:async()=>({enabled:true,account_name:NAME,start_on:from,coverage_days:[],transactions:[]})})});assert.deepEqual(r.ranges,[{from,to}]);
 await assert.rejects(()=>planStatements({policy:{...policy,enabled:false},now}));
});
test('planner continues after the account history exceeds one year',async()=>{
 const oldPolicy={...policy,start_on:'2025-01-01'};
 const r=await planStatements({policy:oldPolicy,now:Date.parse('2026-11-30T01:00:00Z'),fetchAPI:async()=>({ok:true,json:async()=>({enabled:true,account_name:NAME,start_on:oldPolicy.start_on,coverage_days:[],transactions:[]})})});
 assert.equal(r.ranges[0].from,'2025-01-01');assert.equal(r.ranges.at(-1).to,'2026-11-29');
});
test('real PostgreSQL snapshots replay safely, preserve duplicate multiplicity and revisions, reject stale/conflicting data and rollback whole failed periods',async()=>{
 const db=new PGlite();try{
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create table wallet_transactions(id int primary key, price int);insert into wallet_transactions values(1,500);create table wallet_bank_balances(account_key text primary key,balance_yen bigint);insert into wallet_bank_balances values(\'v_neobank_shared\',777);');
  await db.exec(readFileSync(new URL('../supabase/migrations/20261130043140_wallet_bank_statements.sql',import.meta.url),'utf8'));
  const p=extractStatements(snapshot(),now);
  const save=async v=>(await db.query('select wallet_sync_bank_statements($1::jsonb) as r',[v])).rows[0].r;
  assert.equal((await save(p)).changed_days,2);assert.equal((await save(p)).changed_days,0);
  assert.equal((await db.query('select jsonb_array_length(items) as n from wallet_bank_statement_days where spent_on=$1',[to])).rows[0].n,2);
  const stale={...p,retrieved_at:new Date(now-1000).toISOString()};assert.equal((await save(stale)).stale_days,2);
  const conflict=structuredClone(p);conflict.days[1].items=[];await assert.rejects(()=>save(conflict));
  const edited=structuredClone(p);edited.retrieved_at=new Date(now+1000).toISOString();edited.days[1].items=[item()];assert.equal((await save(edited)).changed_days,1);
  assert.equal((await db.query('select count(*)::int as n from wallet_bank_statement_versions')).rows[0].n,3);
  const corrupt=structuredClone(edited);corrupt.retrieved_at=new Date(now+2000).toISOString();corrupt.days[0].items=[item()];corrupt.days[1].spent_on=from;await assert.rejects(()=>save(corrupt));
  assert.equal((await db.query('select jsonb_array_length(items) as n from wallet_bank_statement_days where spent_on=$1',[from])).rows[0].n,0);
  const removed=structuredClone(edited);removed.retrieved_at=new Date(now+3000).toISOString();removed.days[1].items=[];assert.equal((await save(removed)).changed_days,1);
  assert.equal((await db.query('select price from wallet_transactions')).rows[0].price,500);assert.equal(Number((await db.query('select balance_yen from wallet_bank_balances')).rows[0].balance_yen),777);
  const permissions=await db.query("select has_function_privilege('anon','wallet_sync_bank_statements(jsonb)','execute') as anon_execute,has_table_privilege('anon','wallet_bank_statement_days','select') as anon_read");assert.deepEqual(permissions.rows[0],{anon_execute:false,anon_read:false});
  // Entire private runner -> signed save API -> PostgreSQL -> read API -> ledger.
  setup();
  global.fetch=async(url,options)=>{
   await db.exec('set role service_role');
   try{
    if(url.endsWith('/rpc/wallet_sync_bank_statements')){const result=await save(JSON.parse(options.body).payload);return {ok:true,json:async()=>result};}
    const u=new URL(url),filters=u.searchParams.getAll('spent_on');
    const lo=filters.find(s=>s.startsWith('gte.')).slice(4),hi=filters.find(s=>s.startsWith('lte.')).slice(4);
    const rows=(await db.query('select spent_on::text,retrieved_at::text,items from wallet_bank_statement_days where spent_on >= $1::date and spent_on <= $2::date order by spent_on',[lo,hi])).rows;
    for(const row of rows)assert.equal(Number.isFinite(Date.parse(row.retrieved_at)),true,'DB timestamp must parse: '+row.retrieved_at);
    return {ok:true,json:async()=>rows};
   }finally{await db.exec('reset role');}
  };
  const next=snapshot();next.retrieved_at=new Date(now+4000).toISOString();
  const allRead=[];
  const result=await syncStatements({snapshot:next,policy,privateKey,token,now:now+4000,fetchAPI:async(url,options)=>{
   const r=response();
   if(url===APPROVAL_AUDIENCE){const headers=Object.fromEntries(Object.entries(options.headers).map(([k,v])=>[k.toLowerCase(),v]));await saveAPI({method:'POST',headers,body:JSON.parse(options.body)},r);}
   else{await readAPI({method:'GET',query:Object.fromEntries(new URL(url).searchParams)},r);if(r.code===200)allRead.push(...r.body.transactions);}
   return {ok:r.code===200,status:r.code,json:async()=>r.body};
  }});
  assert.equal(result.status,'statements_saved_verified');assert.equal(buildLedger([],allRead,to.slice(0,7),from).spent,2468);
 }finally{await db.close();}
});
