import {readFile,appendFile,mkdir,writeFile,rename} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {approveBalance} from './approve-balance.js';
import {APPROVAL_AUDIENCE} from '../lib/balance-approval.js';
import {NAME,INSTITUTION} from '../lib/bank.js';
const PRIVATE='/workspace/private/futari-wallet-admin';
const policyFile=PRIVATE+'/automation-policy.json';
const logFile=PRIVATE+'/automation.jsonl';
const stateFile=PRIVATE+'/automation-state.json';
const day=t=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(t));
function fail(code){const e=new Error(code);e.code=code;throw e;}
export function extractBalance(snapshot,now=Date.now()){
 if(!snapshot||snapshot.source!=='money_forward_me'||snapshot.currency!=='JPY'||!Array.isArray(snapshot.holdings))fail('ME_RESPONSE_INVALID');
 const retrieved=Date.parse(snapshot.retrieved_at);
 if(!Number.isFinite(retrieved)||now-retrieved>300000||retrieved-now>30000||day(retrieved)!==day(now))fail('ME_RESPONSE_STALE');
 const matches=snapshot.holdings.filter(h=>h&&h.account_name===NAME&&h.institution_name===INSTITUTION);
 if(matches.length!==1)fail('TARGET_NOT_UNIQUE');
 const h=matches[0];
 if(!/預金|現金|cash|deposit/i.test([h.asset_category,h.name].join(' '))||!Number.isSafeInteger(h.current_value)||Math.abs(h.current_value)>1e12)fail('BALANCE_INVALID');
 return {account_name:NAME,institution_name:INSTITUTION,balance_yen:h.current_value,queried_on:day(retrieved)};
}
export async function runUnattended({snapshot,policy,privateKey,token,fetchAPI=fetch,now=Date.now()}){
 if(policy?.enabled!==true||policy.account_name!==NAME||policy.institution_name!==INSTITUTION||policy.api_url!==APPROVAL_AUDIENCE||!['save','dry_run'].includes(policy.mode))fail('POLICY_DISABLED');
 const input=extractBalance(snapshot,now);
 let result;
 try{result=await approveBalance({input,privateKey,token,fetchAPI,confirm:async()=>true,dryRun:policy.mode==='dry_run'});}
 catch{fail('SIGNED_API_FAILED');}
 if(policy.mode==='dry_run')return {status:'dry_run_verified',write_executed:false,me_update_time_known:false};
 let data;
 try{const r=await fetchAPI('https://futari-wallet-six.vercel.app/api/bank?mode=balance',{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)});if(!r.ok)fail('READBACK_FAILED');data=await r.json();}catch{fail('READBACK_FAILED');}
 if(data.account_name!==NAME||!data.balance)fail('READBACK_MISMATCH');
 if(result.updated){if(data.balance.queried_on!==input.queried_on||data.balance.balance_yen!==input.balance_yen)fail('READBACK_MISMATCH');}
 else if(!data.balance.queried_on||data.balance.queried_on<input.queried_on)fail('READBACK_MISMATCH');
 return {status:result.updated?'saved_verified':'same_or_older_day_skipped',write_executed:result.updated,queried_on:input.queried_on,me_update_time_known:false};
}
export async function recordRun(event){
 await mkdir(PRIVATE,{recursive:true,mode:0o700});
 const entry={at:new Date().toISOString(),...event};
 await appendFile(logFile,JSON.stringify(entry)+'\n',{mode:0o600});
 let old={};try{old=JSON.parse(await readFile(stateFile,'utf8'));}catch{}
 const state={...old,last_attempt_at:entry.at,last_status:entry.status,last_error:entry.code||null};
 if(entry.status==='saved_verified')state.last_success_at=entry.at;
 const temporary=stateFile+'.'+randomUUID();await writeFile(temporary,JSON.stringify(state,null,2)+'\n',{mode:0o600});await rename(temporary,stateFile);
 return entry;
}
async function main(){
 const run_id=randomUUID();
 const allowedFailures=['ME_UNAVAILABLE','ME_FETCH_FAILED','ME_RESPONSE_INVALID','TARGET_NOT_UNIQUE','CREDENTIAL_UNAVAILABLE','EXECUTOR_UNAVAILABLE'];
 try{
  if(process.argv[2]==='--failure-code'){
   const code=allowedFailures.includes(process.argv[3])?process.argv[3]:'ME_FETCH_FAILED';
   console.log(JSON.stringify(await recordRun({run_id,status:'failed',code,write_executed:false})));process.exitCode=1;return;
  }
  const policy=JSON.parse(await readFile(policyFile,'utf8'));
  let text='';for await(const chunk of process.stdin){text+=chunk;if(Buffer.byteLength(text)>10000000)fail('ME_RESPONSE_INVALID');}
  let snapshot;try{snapshot=JSON.parse(text);}catch{fail('ME_RESPONSE_INVALID');}
  // Validate before using any signing material.
  extractBalance(snapshot);
  const privateKey=await readFile(process.env.BANK_BALANCE_APPROVAL_KEY_FILE,'utf8');
  const result=await runUnattended({snapshot,policy,privateKey,token:process.env.BANK_SYNC_TOKEN});
  console.log(JSON.stringify(await recordRun({run_id,...result})));
 }catch(e){
  const allowed=['POLICY_DISABLED','ME_RESPONSE_STALE','ME_RESPONSE_INVALID','TARGET_NOT_UNIQUE','BALANCE_INVALID','SIGNED_API_FAILED','READBACK_FAILED','READBACK_MISMATCH'];
  const code=allowed.includes(e.code)?e.code:'LOCAL_CONFIGURATION_FAILED';
  console.log(JSON.stringify(await recordRun({run_id,status:'failed',code,write_executed:(code==='SIGNED_API_FAILED'||code.startsWith('READBACK'))?null:false,write_outcome_unknown:code==='SIGNED_API_FAILED'||code.startsWith('READBACK')})));process.exitCode=1;
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main();
