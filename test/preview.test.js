import { test } from 'node:test';
import assert from 'node:assert/strict';
import budget from '../api/budget.js';
import transactions from '../api/transactions.js';
import bank from '../api/bank.js';
import statements from '../api/bank-statements.js';
import sync from '../api/bank-sync.js';
import { buildLedger } from '../lib/statement-ledger.js';

async function call(handler, method='GET', query={}) {
  const res = { headers:{}, setHeader(k,v) {this.headers[k]=v;},
    status(n) {this.statusCode=n;return this;}, json(body) {this.body=body;} };
  await handler({method,query},res);
  return res;
}

test('preview uses labelled fictional responses, never contacts the live database, and disables writes', async (t) => {
  const previous = process.env.VERCEL_ENV;
  t.after(() => previous === undefined ? delete process.env.VERCEL_ENV : process.env.VERCEL_ENV=previous);
  process.env.VERCEL_ENV='preview';
  const outbound=t.mock.method(globalThis,'fetch', () => {throw Error('No network in preview');});
  const month='2026-12';
  const [total,manual,rows,balance]=await Promise.all([
    call(budget,'GET',{month}),call(transactions),
    call(statements,'GET',{month}),call(bank,'GET',{mode:'balance'})
  ]);
  for (const res of [total,manual,rows,balance]) {
    assert.equal(res.statusCode,200);
    assert.equal(res.headers['Cache-Control'],'no-store');
  }
  assert.equal(total.body.demo,true);
  assert.equal(balance.body.demo,true);
  assert.equal(rows.body.demo,true);
  const ledger=buildLedger(manual.body,rows.body.transactions,month,rows.body.start_on);
  assert.equal(total.body.amount-ledger.spent,36300);
  assert.equal(ledger.rows.length,2);
  assert.ok(ledger.rows.every(row=>row.displayNameKey && row.name.includes('サンプル')));
  for(const [handler, method] of [[budget,'PUT'],[transactions,'POST'],[transactions,'PATCH'],[transactions,'DELETE'],[sync,'POST']]){
    assert.equal((await call(handler,method)).statusCode,405);
  }
  assert.equal(outbound.mock.calls.length,0);
});
