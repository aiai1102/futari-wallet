import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {buildLedger} from '../lib/statement-ledger.js';
class Element{
 constructor(){this.value='';this.children=[];this.textContent='';this.classList={add(){},remove(){},toggle(){}};}
 append(...children){this.children.push(...children);}
 replaceChildren(...children){this.children=children;this.textContent='';}
 reset(){} scrollIntoView(){}
}
async function screen({manual=[],bank=[],fail=false,enabled=true}={}){
 const elements=new Map();const get=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
 let failing=fail;
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const code=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace('import {buildLedger} from "/lib/statement-ledger.js";','');
 const context=vm.createContext({Intl,Date,Map,Set,Number,Promise,buildLedger,document:{getElementById:get,createElement:()=>new Element()},alert:message=>{throw Error(message);},confirm:()=>false,fetch:async url=>{
  const day=get('spent_on').value,month=day.slice(0,7);
  if(url.startsWith('/api/bank-statements'))return {ok:!failing,json:async()=>({enabled,transactions:bank.map(x=>({...x,spent_on:day})),start_on:month+'-01',coverage_days:[{spent_on:day,retrieved_at:new Date().toISOString()}],missing_days:[]})};
  if(url==='/api/transactions')return {ok:true,json:async()=>manual.map(x=>({...x,spent_on:day}))};
  if(url.startsWith('/api/budget'))return {ok:true,json:async()=>({amount:40000})};
  return {ok:true,json:async()=>({balance:null})};
 }});
 vm.runInContext(code,context);
 // Wait for actual load()/loadBank() promises from the page, not a copied renderer.
 await new Promise(resolve=>setImmediate(resolve));
 return {get,context,fail:()=>{failing=true;}};
}
test('actual page includes automatic spending in budget, preserves manual edit/delete and displays source safely',async()=>{
 const s=await screen({manual:[{id:'m',name:'cash',price:500,type:'expense'}],bank:[{id:'b',description:'<script>TEST</script>',amount_yen:1234,type:'expense'},{id:'i',description:'TEST income',amount_yen:10000,type:'income'}]});
 assert.equal(s.get('balance').textContent,'38,266円');
 const rows=s.get('history').children;assert.equal(rows.length,3);
 const bank=rows.find(x=>x.children[0].children[0].textContent==='<script>TEST</script>');assert.equal(bank.children[1].children.length,1);assert.match(bank.children[0].children[1].textContent,/ME自動取得/);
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
