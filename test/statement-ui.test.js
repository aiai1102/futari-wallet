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
 showModal(){this.open=true;} close(){this.open=false;}
}
async function screen({manual=[],bank=[],fail=false,enabled=true,storage=new Map(),saveBlocked=false}={}){
 const elements=new Map();const get=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
 let failing=fail;const calls=[];
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const code=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace('import {buildLedger} from "/lib/statement-ledger.js";','');
 const context=vm.createContext({Intl,Date,Map,Set,Number,Promise,buildLedger,localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>{if(saveBlocked)throw Error("denied");storage.set(key,value);},removeItem:key=>storage.delete(key)},document:{getElementById:get,createElement:()=>new Element()},alert:message=>{throw Error(message);},confirm:()=>false,fetch:async (url,options)=>{
  calls.push([url,options?.method??"GET"]);
  const day=get('spent_on').value,month=day.slice(0,7);
  if(url.startsWith('/api/bank-statements'))return {ok:!failing,json:async()=>({enabled,transactions:bank.map(x=>({...x,spent_on:day})),start_on:month+'-01',coverage_days:[{spent_on:day,retrieved_at:new Date().toISOString()}],missing_days:[]})};
  if(url==='/api/transactions')return {ok:true,json:async()=>manual.map(x=>({...x,spent_on:day}))};
  if(url.startsWith('/api/budget'))return {ok:true,json:async()=>({amount:40000})};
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
 const bank=rows.find(x=>x.children[0].children[0].textContent==='<script>TEST</script>');assert.equal(bank.children[1].children.length,2);assert.equal(bank.children[1].children[1].textContent,"名前を編集");assert.match(bank.children[0].children[1].textContent,/ME自動取得/);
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
test('name edit changes the history label only, persists without writes, and resets',async()=>{
 const storage=new Map();
 const s=await screen({bank:[card],storage});
 row(s,card.description).children[1].children[1].onclick();
 assert.equal(s.get('renameInput').value,card.description);
 s.get('renameInput').value='  豊洲のランチ  ';
 submit(s);
 assert.equal(row(s,'豊洲のランチ').children[1].children[0].textContent,'−1,234円');
 assert.equal(s.get('balance').textContent,'38,766円');
 assert.equal(s.get('renameDialog').open,false);
 assert.ok(s.calls.every(([,method])=>method==='GET'));
 const reloaded=await screen({bank:[{...card,id:'me:day:1'}],storage});
 assert.ok(row(reloaded,'豊洲のランチ'));
 row(reloaded,'豊洲のランチ').children[1].children[1].onclick();
 reloaded.get('renameReset').onclick();
 assert.ok(row(reloaded,card.description));
 assert.equal(storage.size,0);
});
test('identical source lines are not relabeled even if a device already has a name',async()=>{
 const storage=new Map(),s=await screen({bank:[card],storage});
 row(s,card.description).children[1].children[1].onclick();
 s.get('renameInput').value='ランチ';submit(s);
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
 row(s,card.description).children[1].children[1].onclick();
 s.get('renameInput').value='   ';submit(s);
 assert.match(s.get('renameError').textContent,/1〜100/);
 s.get('renameInput').value='ランチ';submit(s);
 assert.match(s.get('renameError').textContent,/保存できません/);
 assert.equal(s.get('renameDialog').open,true);
 s.get('renameCancel').onclick();
 assert.ok(row(s,card.description));
});
