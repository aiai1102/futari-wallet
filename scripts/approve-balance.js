import {readFile} from 'node:fs/promises';
import {createInterface} from 'node:readline/promises';
import {pathToFileURL} from 'node:url';
import {validateBalance} from '../lib/bank.js';
import {APPROVAL_AUDIENCE,payloadDigest,signApproval} from '../lib/balance-approval.js';

export async function approveBalance({input,privateKey,token,confirm,fetchAPI=fetch,url=APPROVAL_AUDIENCE,dryRun=false}){
 const payload=validateBalance({mode:'balance',...input});
 if(typeof token!=='string'||token.length<32)throw Error('Missing admin API token');
 const u=new URL(url);
 if(u.href!==APPROVAL_AUDIENCE && !(u.protocol==='http:'&&u.hostname==='127.0.0.1'&&u.pathname==='/api/bank-sync'&&!u.search&&!u.hash&&!u.username&&!u.password))throw Error('Unapproved destination');
 const digest=payloadDigest(payload);
 if(!await confirm(payload,digest))return {cancelled:true};
 const headers=signApproval(payload,privateKey,undefined,dryRun?'check':'save');
 const r=await fetchAPI(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,...headers},body:JSON.stringify({mode:dryRun?'balance-check':'balance',...payload})});
 if(!r.ok)throw Error(`Balance save failed (HTTP ${r.status}); verify the saved balance before retrying.`);
 const data=await r.json();if(data.success!==true || (dryRun ? data.dry_run!==true||data.write_executed!==false||data.approval_verified!==true : typeof data.updated!=='boolean'))throw Error('Unexpected response; verify saved balance before retrying.');
 return data;
}
async function main(){
 const input=JSON.parse(await readFile(process.argv[2],'utf8'));
 const privateKey=await readFile(process.env.BANK_BALANCE_APPROVAL_KEY_FILE,'utf8');
 const terminal=createInterface({input:process.stdin,output:process.stdout});
 try{
  const result=await approveBalance({input,privateKey,token:process.env.BANK_SYNC_TOKEN,confirm:async(payload,digest)=>{
   console.log('保存内容を確認してください（照会日は銀行側の更新日ではありません）。');
   console.log(JSON.stringify(payload,null,2));
   const answer=await terminal.question(`この内容を本番保存する場合だけ「承認 ${digest}」と入力してください：\n`);
   return answer===`承認 ${digest}`;
  }});
  console.log(result.cancelled?'キャンセルしました。送信していません。':result.updated?'承認済み残高を保存しました。':'古い照会日のため保存値を変更しませんでした。');
 }finally{terminal.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{console.error('登録できませんでした。設定・入力・API応答を確認してください。秘密情報は表示していません。');process.exitCode=1;});
