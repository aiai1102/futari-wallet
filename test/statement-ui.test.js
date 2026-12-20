import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {buildLedger} from '../lib/statement-ledger.js';
class Element{
 constructor(){this.value='';this.children=[];this.textContent='';this.classList={add(){},remove(){},toggle(){}};}
 append(...children){this.children.push(...children);}
 replaceChildren(...children){this.children=children;this.textContent='';}
 reset(){} scrollIntoView(){} focus(){} select(){}
 showModal(){this.open=true;} close(){this.open=false;this.onclose?.();}
}
async function screen({manual=[],bank=[],fail=false,enabled=true,storage=new Map(),saveBlocked=false,demo=true,shared=new Map(),authorized=false,sharedEnabled=true}={}){
 const elements=new Map();const get=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
 let failing=fail,signedIn=authorized;const calls=[];
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const code=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace('import {buildLedger} from "/lib/statement-ledger.js";','');
 const context=vm.createContext({Intl,Date,Map,Set,Number,Promise,buildLedger,localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>{if(saveBlocked)throw Error("denied");storage.set(key,value);},removeItem:key=>storage.delete(key)},document:{getElementById:get,createElement:()=>new Element(),addEventListener(){}},alert:message=>{throw Error(message);},confirm:()=>false,fetch:async (url,options)=>{
  calls.push([url,options?.method??"GET"]);
  const body=options?.body ? JSON.parse(options.body) : null;
  if(url==='/api/statement-edit-session'){
   if(body?.action==='login')signedIn=body.username==='sample'&&body.password==='test-only';
   if(body?.action==='logout')signedIn=false;
   return {ok:true,json:async()=>({authenticated:signedIn,enabled:sharedEnabled})};
  }
  if(url.startsWith('/api/statement-edits')){
   if(!signedIn)return {ok:false,status:401,json:async()=>({})};
   if(options?.method==='PUT')shared.set(body.key,body);
   if(options?.method==='DELETE')shared.delete(body.key);
   return {ok:true,json:async()=>({edits:[...shared.values()]})};
  }
  const day=get('spent_on').value,month=day.slice(0,7);
  if(url.startsWith('/api/bank-statements'))return {ok:!failing,json:async()=>({enabled,transactions:bank.map(x=>({...x,spent_on:day})),start_on:month+'-01',coverage_days:[{spent_on:day,retrieved_at:new Date().toISOString()}],missing_days:[]})};
  if(url==='/api/transactions')return {ok:true,json:async()=>manual.map(x=>({...x,spent_on:day}))};
  if(url.startsWith('/api/budget'))return {ok:true,json:async()=>({amount:40000,demo})};
  return {ok:true,json:async()=>({balance:null})};
 }});
 vm.runInContext(code,context);
 // Wait for actual load()/loadBank() promises from the page, not a copied renderer.
 await new Promise(resolve=>setImmediate(resolve));
 return {get,context,calls,updateBank:values=>{bank=values;},fail:()=>{failing=true;}};
}
test('actual page includes automatic spending in budget, preserves manual edit/delete and displays source safely',async()=>{
 const s=await screen({manual:[{id:'m',name:'cash',price:500,type:'expense'}],bank:[{id:'b',description:'<script>TEST</script>',amount_yen:1234,type:'expense'},{id:'i',description:'TEST income',amount_yen:10000,type:'income'}]});
 assert.equal(s.get('balance').textContent,'38,266円');
 const rows=s.get('history').children;assert.equal(rows.length,3);
 const bank=rows.find(x=>x.children[0].children[0].textContent==='<script>TEST</script>');assert.equal(bank.children[1].children.length,2);assert.equal(bank.children[1].children[1].textContent,"明細を編集");assert.match(bank.children[0].children[1].textContent,/ME自動取得/);
 const manual=rows.find(x=>x.children[0].children[0].textContent==='cash');assert.equal(manual.children[1].children.length,3);
 manual.children[1].children[1].onclick();assert.equal(s.get('manualPanel').open,true);assert.equal(s.get('name').value,'cash');
});
test('page holds duplicate candidates without double deduction and retains last snapshot on read failure',async()=>{
 const s=await screen({manual:[{id:'m',name:'manual',price:1234,type:'expense'}],bank:[{id:'b',description:'TEST bank',amount_yen:1234,type:'expense'}]});
 assert.equal(s.get('balance').textContent,'38,766円');assert.match(s.get('ledgerStatus').textContent,/計上保留/);
 s.fail();await vm.runInContext('load()',s.context);assert.equal(s.get('balance').textContent,'38,766円');assert.match(s.get('ledgerStatus').textContent,/前回取得/);
});
test('first failed bank read never displays a falsely complete remaining budget',async()=>{
 const s=await screen({fail:true});assert.equal(s.get('balance').textContent,'—');assert.match(s.get('ledgerStatus').textContent,/確定できません/);
});

const row = (s,name) => s.get('history').children.find(x=>x.children[0].children[0].textContent===name);
const submit = s => s.get('renameForm').onsubmit({preventDefault(){}});
const card = {id:'me:day:0',description:'ABC PAYMENT',amount_yen:1234,type:'expense'};
test('sample name and memo persist only in demo storage, not ledger or API, and reset',async()=>{
 const storage=new Map();
 const s=await screen({bank:[card],storage});
 await row(s,card.description).children[1].children[1].onclick();
 assert.equal(s.get('renameInput').value,'');
 assert.match(s.get('renameOriginal').textContent,/ABC PAYMENT/);
 s.get('renameMemo').value='2人でランチ';
 s.get('renameInput').value='  豊洲のランチ  ';
 await submit(s);
 assert.equal(row(s,'豊洲のランチ').children[1].children[0].textContent,'−1,234円');
 assert.equal(row(s,'豊洲のランチ').children[0].children[2].textContent,'2人でランチ');
 assert.equal(s.get('balance').textContent,'38,766円');
 assert.equal(s.get('renameDialog').open,false);
 assert.ok(s.calls.every(([,method])=>method==='GET'));
 const reloaded=await screen({bank:[{...card,id:'me:day:1'}],storage});
 assert.ok(row(reloaded,'豊洲のランチ'));
 await row(reloaded,'豊洲のランチ').children[1].children[1].onclick();
 await reloaded.get('renameReset').onclick();
 assert.ok(row(reloaded,card.description));
 assert.equal(storage.size,0);
});
test('identical source lines are not relabeled even if a device already has a name',async()=>{
 const storage=new Map(),s=await screen({bank:[card],storage});
 await row(s,card.description).children[1].children[1].onclick();
 s.get('renameInput').value='ランチ';await submit(s);
 s.updateBank([card,{...card,id:'me:day:1'}]);
 await vm.runInContext('load()',s.context);
 assert.equal(s.get('history').children.length,2);
 for(const r of s.get('history').children){
  assert.equal(r.children[0].children[0].textContent,card.description);
  assert.equal(r.children[1].children.length,1);
 }
 assert.equal(s.get('balance').textContent,'37,532円');
});
test('cancel and blocked browser storage keep the original label',async()=>{
 const s=await screen({bank:[card],saveBlocked:true});
 await row(s,card.description).children[1].children[1].onclick();
 s.get('renameInput').value='長'.repeat(81);await submit(s);
 assert.match(s.get('renameError').textContent,/80文字/);
 s.get('renameInput').value='ランチ';await submit(s);
 assert.match(s.get('renameError').textContent,/保存できません/);
 assert.equal(s.get('renameDialog').open,true);
 s.get('renameCancel').onclick();
 assert.ok(row(s,card.description));
});

test('two sessions share only display name and memo through private API, not localStorage',async()=>{
 const shared=new Map(),storage=new Map();
 const first=await screen({bank:[card],shared,storage,demo:false,authorized:true});
 await row(first,card.description).children[1].children[1].onclick();
 first.get('renameInput').value='チームラボのチケット';
 first.get('renameMemo').value='2人分';
 await submit(first);
 assert.equal(row(first,'チームラボのチケット').children[0].children[2].textContent,'2人分');
 assert.equal(first.get('balance').textContent,'38,766円');
 assert.equal(storage.size,0);
 assert.deepEqual(first.calls.filter(([,method])=>method!=='GET'),[['/api/statement-edits','PUT']]);
 const other=await screen({bank:[{...card,id:'me:day:4'}],shared,demo:false,authorized:true});
 assert.equal(row(other,'チームラボのチケット').children[0].children[2].textContent,'2人分');
 const guest=await screen({bank:[card],shared,demo:false});
 assert.ok(row(guest,card.description));
 assert.equal(row(guest,'チームラボのチケット'),undefined);
 assert.equal(guest.calls.filter(([url])=>url.startsWith('/api/statement-edits')).length,0);
 await row(guest,card.description).children[1].children[1].onclick();
 assert.equal(guest.get('statementLogin').open,true);
 guest.get('statementUsername').value='sample';
 guest.get('statementPassword').value='test-only';
 await guest.get('statementLoginForm').onsubmit({preventDefault(){}});
 assert.equal(guest.get('renameDialog').open,true);
 assert.equal(guest.get('renameInput').value,'チームラボのチケット');
 await row(other,'チームラボのチケット').children[1].children[1].onclick();
 await other.get('renameReset').onclick();
 assert.equal(shared.size,0);
 await vm.runInContext('load()',first.context);
 assert.ok(row(first,card.description));
 assert.equal(first.get('balance').textContent,'38,766円');
});

test('memo-only edit keeps the source label and is cleared from the screen on logout',async()=>{
 const shared=new Map(),s=await screen({bank:[card],shared,demo:false,authorized:true});
 await row(s,card.description).children[1].children[1].onclick();
 s.get('renameMemo').value='<svg onload=alert(1)>';
 await submit(s);
 assert.equal(row(s,card.description).children[0].children[2].textContent,'<svg onload=alert(1)>');
 await s.get('statementEditLogout').onclick();
 assert.equal(row(s,card.description).children[0].children.length,2);
 assert.equal(shared.size,1);
});

test('a disabled production editor leaves old transaction and budget views usable',async()=>{
 const s=await screen({bank:[card],demo:false,sharedEnabled:false});
 assert.equal(row(s,card.description).children[1].children.length,1);
 assert.equal(s.get('balance').textContent,'38,766円');
 assert.equal(s.calls.filter(([url])=>url.startsWith('/api/statement-edits')).length,0);
});
