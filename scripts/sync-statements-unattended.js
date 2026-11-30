import {readFile,appendFile,mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {NAME,INSTITUTION,date} from '../lib/bank.js';
import {extractStatements,jstDay,nextDay} from '../lib/statements.js';
import {APPROVAL_AUDIENCE,signApproval,canonical} from '../lib/balance-approval.js';
const PRIVATE='/workspace/private/futari-wallet-admin';
function checkPolicy(policy){
  if(policy?.enabled!==true||policy.account_name!==NAME||policy.institution_name!==INSTITUTION||policy.api_url!==APPROVAL_AUDIENCE||!date(policy.start_on))throw Error('STATEMENT_POLICY_DISABLED');
}
async function readMonth(month,fetchAPI){
  const response=await fetchAPI(`https://futari-wallet-six.vercel.app/api/bank-statements?month=${month}`,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw Error('STATEMENT_READBACK_FAILED');
  const data=await response.json();
  if(data.enabled!==true||data.account_name!==NAME||!Array.isArray(data.transactions)||!Array.isArray(data.coverage_days))throw Error('STATEMENT_READBACK_FAILED');
  return data;
}
export async function planStatements({policy,fetchAPI=fetch,now=Date.now()}){
  checkPolicy(policy);
  const to=new Date(Date.parse(jstDay(now)+'T00:00:00Z')-86400000).toISOString().slice(0,10);
  if(policy.start_on>to)return {ranges:[],through:to};
  if(Date.parse(to)-Date.parse(policy.start_on)>366*86400000)throw Error('STATEMENT_HISTORY_TOO_LONG');
  const covered=new Set();let month=policy.start_on.slice(0,7);
  while(month<=to.slice(0,7)){
    const data=await readMonth(month,fetchAPI);
    if(data.start_on!==policy.start_on)throw Error('STATEMENT_START_MISMATCH');
    for(const d of data.coverage_days)covered.add(d.spent_on);
    month=nextDay(new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).toISOString().slice(0,10)).slice(0,7);
  }
  const rolling=new Date(Date.parse(to+'T00:00:00Z')-30*86400000).toISOString().slice(0,10);
  const ranges=[];let current=null;
  for(let d=policy.start_on;d<=to;d=nextDay(d)){
    if(d>=rolling||!covered.has(d)){
      if(current&&nextDay(current.to)===d&&Date.parse(d)-Date.parse(current.from)<31*86400000)current.to=d;
      else {current={from:d,to:d};ranges.push(current);}
    }else current=null;
  }
  return {ranges,through:to};
}
export async function syncStatements({snapshot,policy,privateKey,token,fetchAPI=fetch,now=Date.now()}){
  checkPolicy(policy);
  const payload=extractStatements(snapshot,now);
  if(payload.coverage.from<policy.start_on)throw Error('STATEMENT_BEFORE_START');
  if(typeof token!=='string'||token.length<32)throw Error('STATEMENT_CREDENTIAL_MISSING');
  const headers=signApproval(payload,privateKey,undefined,'statements-save');
  const response=await fetchAPI(APPROVAL_AUDIENCE,{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,...headers},body:JSON.stringify({mode:'statements',...payload})});
  if(!response.ok)throw Error('STATEMENT_API_FAILED');
  const saved=await response.json();
  if(saved.success!==true||!Number.isInteger(saved.accepted_days)||!Number.isInteger(saved.stale_days)||!Number.isInteger(saved.changed_days)||saved.accepted_days<0||saved.stale_days<0||saved.changed_days<0||saved.changed_days>saved.accepted_days||saved.accepted_days+saved.stale_days!==payload.days.length)throw Error('STATEMENT_API_FAILED');
  const read=new Map();
  for(const month of new Set(payload.days.map(d=>d.spent_on.slice(0,7)))){
    const data=await readMonth(month,fetchAPI);
    if(data.start_on!==policy.start_on)throw Error('STATEMENT_START_MISMATCH');
    for(const d of data.coverage_days)read.set(d.spent_on,{retrieved_at:d.retrieved_at,items:data.transactions.filter(t=>t.spent_on===d.spent_on).map(t=>({description:t.description,amount_yen:t.amount_yen,type:t.type}))});
  }
  let superseded=false;
  for(const d of payload.days){
    const actual=read.get(d.spent_on);const at=Date.parse(actual?.retrieved_at);
    if(!actual||!Number.isFinite(at)||at<Date.parse(payload.retrieved_at))throw Error('STATEMENT_READBACK_MISMATCH');
    if(at>Date.parse(payload.retrieved_at)){superseded=true;continue;}
    if(canonical(actual.items)!==canonical(d.items))throw Error('STATEMENT_READBACK_MISMATCH');
  }
  return {status:superseded?'statements_superseded':'statements_saved_verified',coverage:payload.coverage,changed_days:saved.changed_days,transaction_count:payload.days.reduce((s,d)=>s+d.items.length,0),me_update_time_known:false};
}
async function log(event){
  await mkdir(PRIVATE,{recursive:true,mode:0o700});
  const result={at:new Date().toISOString(),run_id:randomUUID(),component:'statements',...event};
  await appendFile(PRIVATE+'/statement-automation.jsonl',JSON.stringify(result)+'\n',{mode:0o600});return result;
}
async function main(){
  let phase='before_send';
  try{
    if(process.argv[2]==='--failure-code'){
      const code=['ME_UNAVAILABLE','ME_FETCH_FAILED','ME_COVERAGE_INCOMPLETE','TARGET_NOT_UNIQUE'].includes(process.argv[3])?process.argv[3]:'ME_FETCH_FAILED';
      console.log(JSON.stringify(await log({status:'failed',code,write_executed:false})));process.exitCode=1;return;
    }
    const policy=JSON.parse(await readFile(PRIVATE+'/statement-automation-policy.json','utf8'));
    checkPolicy(policy);
    if(process.argv[2]==='--plan'){console.log(JSON.stringify(await planStatements({policy})));return;}
    let text='';for await(const part of process.stdin){text+=part;if(Buffer.byteLength(text)>1500000)throw Error('ME_STATEMENTS_INVALID');}
    const snapshot=JSON.parse(text);extractStatements(snapshot);
    const privateKey=await readFile(process.env.BANK_BALANCE_APPROVAL_KEY_FILE,'utf8');
    phase='sending';
    const result=await syncStatements({snapshot,policy,privateKey,token:process.env.BANK_SYNC_TOKEN});
    console.log(JSON.stringify(await log(result)));
  }catch(e){
    const allowed=/^(?:STATEMENT_[A-Z_]+|ME_(?:STATEMENTS_INVALID|COVERAGE_INCOMPLETE)|INVALID_(?:STATEMENTS|COVERAGE))$/;
    const code=allowed.test(e.message)?e.message:'STATEMENT_LOCAL_FAILED';
    console.log(JSON.stringify(await log({status:'failed',code,write_executed:phase==='before_send'?false:null,write_outcome_unknown:phase==='sending'})));process.exitCode=1;
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main();
