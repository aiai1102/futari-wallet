// Shared browser/server-free calculation. A matching manual entry is a candidate,
// never proof that two real transactions are identical.
export function buildLedger(manual, bank, month, startOn) {
  const manualRows=manual.filter(x=>x.spent_on.startsWith(month)).map(x=>({...x,source:'manual',counted:true}));
  const key=x=>JSON.stringify([x.spent_on,x.type,x.price]);
  const candidates=new Set(manualRows.map(key));
  const bankRows=bank.filter(x=>x.spent_on.startsWith(month)).map(x=>{
    const row={...x,name:x.description,price:x.amount_yen,source:'money_forward_me'};
    row.before_start=!startOn||row.spent_on<startOn;
    row.pending=!row.before_start&&candidates.has(key(row));
    row.counted=!row.before_start&&!row.pending;return row;
  });
  const rows=[...manualRows,...bankRows].sort((a,b)=>b.spent_on.localeCompare(a.spent_on)||String(a.id).localeCompare(String(b.id)));
  const sum=type=>rows.filter(x=>x.counted&&x.type===type).reduce((s,x)=>s+x.price,0);
  return {rows,spent:sum('expense'),income:sum('income'),pending:bankRows.filter(x=>x.pending).length};
}
