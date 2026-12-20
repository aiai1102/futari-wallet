import http from 'node:http';
import {readFile} from 'node:fs/promises';
import bank from '../api/bank.js';
import sync from '../api/bank-sync.js';
import transactions from '../api/transactions.js';
import budget from '../api/budget.js';
import statements from '../api/bank-statements.js';
import statementEditSession from '../api/statement-edit-session.js';
import statementEdits from '../api/statement-edits.js';
const routes = {'/api/bank':bank,'/api/bank-sync':sync,'/api/transactions':transactions,'/api/budget':budget,'/api/bank-statements':statements,'/api/statement-edit-session':statementEditSession,'/api/statement-edits':statementEdits};
http.createServer(async(req,res)=>{
 const url = new URL(req.url,'http://localhost'); req.query=Object.fromEntries(url.searchParams);
 res.status = n => {res.statusCode=n;return res;};res.json = value => {res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));};
 try {
  if (routes[url.pathname]) {
   let body='';for await (const chunk of req) {body+=chunk;if(Buffer.byteLength(body)>1500000) return res.status(413).json({error:'Too large'});}
   if(body) {try {req.body=JSON.parse(body);} catch {return res.status(400).json({error:'Invalid JSON'});}}
   return await routes[url.pathname](req,res);
  }
  if(req.method==='GET' && ['/','/index.html'].includes(url.pathname)) {res.setHeader('Content-Type','text/html; charset=utf-8');res.end(await readFile(new URL('../index.html',import.meta.url)));return;}
  if(req.method==='GET' && url.pathname==='/lib/statement-ledger.js'){res.setHeader('Content-Type','text/javascript; charset=utf-8');res.end(await readFile(new URL('../lib/statement-ledger.js',import.meta.url)));return;}
  res.status(404).json({error:'Not found'});
 } catch {res.status(500).json({error:'Local server error'});}
}).listen(3000,'127.0.0.1',()=>console.log('Local app: http://127.0.0.1:3000'));
