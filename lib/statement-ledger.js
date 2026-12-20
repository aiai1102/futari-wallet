// Shared browser/server-free calculation. A matching manual entry is a candidate,
// never proof that two real transactions are identical.
export function buildLedger(manual, bank, month, startOn) {
  const manualRows=manual.filter(x=>x.spent_on.startsWith(month)).map(x=>({...x,source:'manual',counted:true}));
  const key=x=>JSON.stringify([x.spent_on,x.type,x.price]);
  const candidates=new Set(manualRows.map(key));
  const statementKeys=new Map();
  const monthBank=bank.filter(x=>x.spent_on.startsWith(month));
  for(const x of monthBank) {
    const k=bankIdentity(x);
    statementKeys.set(k,(statementKeys.get(k)||0)+1);
  }
  const bankRows=monthBank.map(x=>{
    const row={...x,name:x.description,price:x.amount_yen,source:'money_forward_me'};
    const k=bankIdentity(x);
    if(statementKeys.get(k)===1)row.displayNameKey=k;
    row.before_start=!startOn||row.spent_on<startOn;
    row.pending=!row.before_start&&candidates.has(key(row));
    row.counted=!row.before_start&&!row.pending;return row;
  });
  const rows=[...manualRows,...bankRows].sort((a,b)=>b.spent_on.localeCompare(a.spent_on)||String(a.id).localeCompare(String(b.id)));
  const sum=type=>rows.filter(x=>x.counted&&x.type===type).reduce((s,x)=>s+x.price,0);
  return {rows,spent:sum('expense'),income:sum('income'),pending:bankRows.filter(x=>x.pending).length};
}

// The provider exposes no durable per-row ID. Day-index IDs can move after a sync.
// Do not assign overrides to rows that are indistinguishable by source fields.
const bankIdentity = x => JSON.stringify([x.spent_on,x.type,x.amount_yen,x.description]);
