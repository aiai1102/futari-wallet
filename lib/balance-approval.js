import {createHash,createPublicKey,createPrivateKey,sign,verify} from 'node:crypto';
export const APPROVAL_AUDIENCE='https://futari-wallet-six.vercel.app/api/bank-sync';
export function canonical(value){
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
 return JSON.stringify(value);
}
export function payloadDigest(payload){return createHash('sha256').update(canonical(payload)).digest('hex');}
function message(payload,time,purpose){return Buffer.from(`futari-wallet/balance-approval/v1\n${APPROVAL_AUDIENCE}\n${purpose}\n${time}\n${canonical(payload)}`);}
export function signApproval(payload,privateKey,time=Math.floor(Date.now()/1000),purpose='save'){
 return {'x-wallet-approval-time':String(time),'x-wallet-approval':sign(null,message(payload,String(time),purpose),createPrivateKey(privateKey)).toString('base64url')};
}
export function verifyApproval(req,payload,now=Math.floor(Date.now()/1000)){
 try{
  const key=process.env.BANK_BALANCE_APPROVAL_PUBLIC_KEY;
  const time=req.headers['x-wallet-approval-time'],sig=req.headers['x-wallet-approval'];
  if(!key||typeof time!=='string'||!/^\d{10}$/.test(time)||typeof sig!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(sig))return false;
  if(now-Number(time)>300||Number(time)-now>30)return false;
  const publicKey=createPublicKey({key:Buffer.from(key,'base64'),format:'der',type:'spki'});
  if(publicKey.asymmetricKeyType!=='ed25519')return false;
  const purpose=req.body?.mode==='balance-check'?'check':req.body?.mode==='statements'?'statements-save':'save';
  return verify(null,message(payload,time,purpose),publicKey,Buffer.from(sig,'base64url'));
 }catch{return false;}
}
