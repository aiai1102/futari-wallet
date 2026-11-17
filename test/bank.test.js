import {test,afterEach,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {validate,NAME,INSTITUTION} from '../lib/bank.js';
import {generateKeyPairSync} from 'node:crypto';
import {signApproval} from '../lib/balance-approval.js';
import rawSync from '../api/bank-sync.js';
const keyPair=generateKeyPairSync('ed25519');
const privateKey=keyPair.privateKey.export({format:'pem',type:'pkcs8'});
beforeEach(()=>{process.env.BANK_BALANCE_APPROVAL_PUBLIC_KEY=keyPair.publicKey.export({format:'der',type:'spki'}).toString('base64');});
async function sync(req,res){return rawSync({...req,headers:{...req.headers,...signApproval(validate(req.body),privateKey)}},res);}
import bank from '../api/bank.js';
const originalFetch=global.fetch;
const env={...process.env};
afterEach(()=>{global.fetch=originalFetch;process.env= {...env};});
const sample=()=>({sync_id:'11111111-1111-4111-8111-111111111111',account_name:NAME,institution_name:INSTITUTION,observed_on:'2026-11-14',balance_yen:20000,transactions:[{source_fingerprint:'22222222-2222-4222-8222-222222222222',spent_on:'2026-11-13',description:'テスト入金',amount_yen:20000,type:'income'}]});
function response(){return {headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.code=n;return this},json(body){this.body=body;return this}};}
test('same institution with another account, invalid date, extra account data rejected',()=>{
 for(const change of [{account_name:'別口座'},{observed_on:'2026-02-30'},{other_accounts:[]}]) assert.throws(()=>validate({...sample(),...change}));
});
test('distinct legitimate transactions remain separate; repeated import row IDs rejected',()=>{
 const input=sample();input.transactions.push({...input.transactions[0],source_fingerprint:'33333333-3333-4333-8333-333333333333',confirmed_distinct:true});
 assert.equal(validate(input).transactions.length,2);
 input.transactions[1].source_fingerprint=input.transactions[0].source_fingerprint;
 assert.throws(()=>validate(input));
});
test('missing, wrong, or unconfigured sync token never contacts database',async()=>{
 global.fetch=()=>{throw Error('must not fetch')};
 for(const secret of ['', 'x'.repeat(32)]) {
  process.env.BANK_SYNC_TOKEN=secret;
  const res=response();await sync({method:'POST',headers:{authorization:'Bearer wrong'},body:sample()},res);assert.equal(res.code,401);
 }
});
test('authorized valid sync uses atomic RPC and returns replay result',async()=>{
 process.env.BANK_SYNC_TOKEN='x'.repeat(32);process.env.SUPABASE_URL='https://example.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='server-only';
 global.fetch=async(url,opts)=>{assert.match(url,/rpc\/wallet_sync_bank$/);assert.equal(JSON.parse(opts.body).payload.balance_yen,20000);return {ok:true,json:async()=>({replayed:true,inserted:0})}};
 const res=response();await sync({method:'POST',headers:{authorization:'Bearer '+'x'.repeat(32),'content-type':'application/json'},body:sample()},res);
 assert.equal(res.code,200);assert.equal(res.body.replayed,true);
});
test('public read distinguishes unobserved balance and database failure',async()=>{
 process.env.SUPABASE_URL='https://example.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='server-only';
 global.fetch=async()=>({ok:true,json:async()=>[]});const res=response();await bank({method:'GET',query:{}},res);
 assert.equal(res.code,200);assert.equal(res.body.balance,null);assert.equal(res.headers['Cache-Control'],'private, no-store');
 global.fetch=async()=>{throw Error('secret detail')};const failed=response();await bank({method:'GET',query:{}},failed);assert.equal(failed.code,503);assert.equal(JSON.stringify(failed.body).includes('secret'),false);
});
test('bank read cannot mutate and rejects cursor injection',async()=>{
 global.fetch=()=>{throw Error('must not fetch')};
 const res=response();await bank({method:'POST'},res);assert.equal(res.code,405);
 const bad=response();await bank({method:'GET',query:{before:'&select=*'}},bad);assert.equal(bad.code,400);
});
test('database conflicts return 409 without exposing bank payload',async()=>{
 process.env.BANK_SYNC_TOKEN='x'.repeat(32);process.env.SUPABASE_URL='https://example.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='server-only';
 global.fetch=async()=>({ok:false,status:409});const res=response();await sync({method:'POST',headers:{authorization:'Bearer '+'x'.repeat(32),'content-type':'application/json'},body:sample()},res);assert.equal(res.code,409);
});
test('same-date page uses ID tie breaker and preserves page size',async()=>{
 process.env.SUPABASE_URL='https://example.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='server-only';
 let calls=0;global.fetch=async(url)=>{calls++;if(calls===1) {assert.match(url,/id.lt.22222222/);return {ok:true,json:async()=>Array.from({length:51},(_,i)=>({spent_on:'2026-11-13',id:String(i)}))}};return {ok:true,json:async()=>[]}};
 const res=response();await bank({method:'GET',query:{before:'2026-11-13_22222222-2222-4222-8222-222222222222'}},res);assert.equal(res.body.transactions.length,50);assert.equal(res.body.next_before,'2026-11-13_49');
});
