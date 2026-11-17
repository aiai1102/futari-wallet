import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {signApproval,verifyApproval,payloadDigest,APPROVAL_AUDIENCE} from '../lib/balance-approval.js';
import {approveBalance} from '../scripts/approve-balance.js';
import handler from '../api/bank-sync.js';
const pair=generateKeyPairSync('ed25519'),other=generateKeyPairSync('ed25519');
const key=pair.privateKey.export({format:'pem',type:'pkcs8'});
const pub=pair.publicKey.export({format:'der',type:'spki'}).toString('base64');
const token='test-admin-token-'.repeat(4),env={...process.env},originalFetch=global.fetch;
afterEach(()=>{process.env={...env};global.fetch=originalFetch;});
const input=()=>({account_name:'V NEOBANK（共有口座）',institution_name:'ドコモＳＭＴＢネット銀行',balance_yen:12345,queried_on:'2020-01-14'});
const res=()=>({setHeader(){},status(n){this.code=n;return this},json(body){this.body=body;return this}});
function setup(){process.env.BANK_SYNC_TOKEN=token;process.env.BANK_BALANCE_APPROVAL_PUBLIC_KEY=pub;process.env.SUPABASE_URL='https://mock-db.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='test-only';}
test('approval is bound to exact payload, trusted key and five-minute time window',()=>{
 setup();const p=input(),now=Math.floor(Date.now()/1000),headers=signApproval(p,key,now);
 assert.equal(verifyApproval({headers},p,now),true);
 for(const change of [{balance_yen:23456},{queried_on:'2020-01-15'},{account_name:'other'}])assert.equal(verifyApproval({headers},{...p,...change},now),false);
 assert.equal(verifyApproval({headers},p,now+301),false);assert.equal(verifyApproval({headers},p,now-31),false);
 const wrong=signApproval(p,other.privateKey.export({format:'pem',type:'pkcs8'}),now);assert.equal(verifyApproval({headers:wrong},p,now),false);
 delete process.env.BANK_BALANCE_APPROVAL_PUBLIC_KEY;assert.equal(verifyApproval({headers},p,now),false);
});
test('API token alone cannot save a balance; no database call before approval',async()=>{
 setup();global.fetch=()=>{throw Error('DB must not be reached')};const r=res();
 await handler({method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:{mode:'balance',...input()}},r);
 assert.equal(r.code,403);assert.equal(r.body.error,'Administrator approval required');
});
test('cancelled review performs no request and does not need to use the signing key',async()=>{
 let calls=0;
 const result=await approveBalance({input:input(),privateKey:'unused',token,confirm:async(p,digest)=>{assert.equal(p.balance_yen,12345);assert.equal(digest,payloadDigest(p));return false},fetchAPI:()=>{calls++;throw Error('must not fetch')}});
 assert.equal(result.cancelled,true);assert.equal(calls,0);
});
test('approved fictional data flows through existing API; tampered/rejected requests do not save',async()=>{
 setup();let writes=0;global.fetch=async(url,options)=>{assert.equal(url,'https://mock-db.invalid/rest/v1/rpc/wallet_sync_bank_balance');assert.equal(JSON.parse(options.body).payload.balance_yen,12345);writes++;return {ok:true,json:async()=>({success:true,updated:true})}};
 const result=await approveBalance({input:input(),privateKey:key,token,confirm:async()=>true,fetchAPI:async(url,options)=>{
  assert.equal(url,APPROVAL_AUDIENCE);assert.equal(options.redirect,'error');
  const req={method:'POST',headers:{authorization:options.headers.Authorization,'content-type':'application/json',...options.headers},body:JSON.parse(options.body)};
  const response=res();await handler(req,response);assert.equal(response.code,200);
  const bad=res();await handler({...req,body:{...req.body,balance_yen:23456}},bad);assert.equal(bad.code,403);
  return {ok:true,json:async()=>response.body};
 }});
 assert.equal(result.success,true);assert.equal(result.updated,true);assert.equal(writes,1);
});
test('approval client never redirects credentials or sends to an arbitrary host',async()=>{
 for(const url of ['https://evil.example/api/bank-sync','http://example.com/api/bank-sync'])await assert.rejects(()=>approveBalance({input:input(),privateKey:key,token,url,confirm:async()=>true}));
 await assert.rejects(()=>approveBalance({input:input(),privateKey:key,token,confirm:async()=>true,fetchAPI:async()=>({ok:false,status:403})}),/HTTP 403/);
});
test('signed check only reads storage and its approval cannot be reused for a save',async()=>{
 setup();let reads=0;global.fetch=async(url,opts)=>{assert.match(url,/wallet_bank_balances\?/);assert.equal(opts.method,undefined);reads++;return {ok:true,json:async()=>[]};};
 const payload=input(),headers={authorization:'Bearer '+token,'content-type':'application/json',...signApproval(payload,key,undefined,'check')};
 const checked=res();await handler({method:'POST',headers,body:{mode:'balance-check',...payload}},checked);
 assert.equal(checked.code,200);assert.equal(checked.body.write_executed,false);assert.equal(reads,1);
 const attack=res();await handler({method:'POST',headers,body:{mode:'balance',...payload}},attack);assert.equal(attack.code,403);assert.equal(reads,1);
});
