import {NAME, INSTITUTION, date} from './bank.js';

export const jstDay = (now = Date.now()) => new Intl.DateTimeFormat('en-CA', {
  timeZone:'Asia/Tokyo', year:'numeric', month:'2-digit', day:'2-digit'
}).format(new Date(now));
export const nextDay = day => new Date(Date.parse(day+'T00:00:00Z')+86400000).toISOString().slice(0,10);
export function dayRange(from,to) {
  if(!date(from)||!date(to)||from>to||Date.parse(to)-Date.parse(from)>92*86400000)throw Error('INVALID_COVERAGE');
  const days=[];for(let day=from;day<=to;day=nextDay(day))days.push(day);return days;
}
const exactKeys=(object,keys)=>object&&typeof object==='object'&&!Array.isArray(object)&&Object.keys(object).every(k=>keys.includes(k));
export function validateStatements(input,now=Date.now()) {
  const invalid=()=>{throw Error('INVALID_STATEMENTS');};
  if(!exactKeys(input,['account_name','institution_name','retrieved_at','coverage','days'])||input.account_name!==NAME||input.institution_name!==INSTITUTION)invalid();
  const at=Date.parse(input.retrieved_at);
  if(typeof input.retrieved_at!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(input.retrieved_at)||!Number.isFinite(at)||now-at>300000||at-now>30000)invalid();
  if(!exactKeys(input.coverage,['from','to','complete'])||input.coverage.complete!==true)invalid();
  const days=dayRange(input.coverage.from,input.coverage.to);
  if(input.coverage.to>=jstDay(at)||!Array.isArray(input.days)||input.days.length!==days.length)invalid();
  let total=0;
  const normalized=input.days.map((entry,i)=>{
    if(!exactKeys(entry,['spent_on','items'])||entry.spent_on!==days[i]||!Array.isArray(entry.items)||entry.items.length>500)invalid();
    const items=entry.items.map(t=>{
      if(!exactKeys(t,['description','amount_yen','type'])||typeof t.description!=='string'||!t.description.trim()||t.description.length>1000||!Number.isSafeInteger(t.amount_yen)||t.amount_yen<=0||t.amount_yen>1e12||!['income','expense'].includes(t.type))invalid();
      return {description:t.description,amount_yen:t.amount_yen,type:t.type};
    }).sort((a,b)=>JSON.stringify(a)<JSON.stringify(b)?-1:JSON.stringify(a)>JSON.stringify(b)?1:0);
    total+=items.length;return {spent_on:entry.spent_on,items};
  });
  if(total>5000)invalid();
  return {account_name:NAME,institution_name:INSTITUTION,retrieved_at:input.retrieved_at,coverage:{from:days[0],to:days.at(-1),complete:true},days:normalized};
}

// Segments must partition the entire requested period, including empty days.
// Only already-filtered target-account rows may cross into this private runner.
export function extractStatements(snapshot,now=Date.now()) {
  if(!exactKeys(snapshot,['source','currency','account_name','institution_name','retrieved_at','coverage','segments'])||snapshot.source!=='money_forward_me'||snapshot.currency!=='JPY'||!Array.isArray(snapshot.segments))throw Error('ME_STATEMENTS_INVALID');
  const days=dayRange(snapshot.coverage?.from,snapshot.coverage?.to);
  if(snapshot.coverage?.complete!==true)throw Error('ME_COVERAGE_INCOMPLETE');
  const grouped=new Map(days.map(day=>[day,[]]));let expected=days[0];
  for(const segment of snapshot.segments){
    if(!exactKeys(segment,['from','to','complete','transactions'])||segment.complete!==true||segment.from!==expected||!date(segment.to)||segment.to<segment.from||segment.to>days.at(-1)||!Array.isArray(segment.transactions)||segment.transactions.length>500)throw Error('ME_COVERAGE_INCOMPLETE');
    for(const t of segment.transactions){
      if(t?.account?.name!==NAME||t?.account?.institution_name!==INSTITUTION||!date(t.date)||t.date<segment.from||t.date>segment.to)throw Error('ME_STATEMENTS_INVALID');
      grouped.get(t.date).push({description:t.description,amount_yen:t.amount,type:t.type});
    }
    expected=nextDay(segment.to);
  }
  if(expected!==nextDay(days.at(-1)))throw Error('ME_COVERAGE_INCOMPLETE');
  return validateStatements({account_name:snapshot.account_name,institution_name:snapshot.institution_name,retrieved_at:snapshot.retrieved_at,coverage:snapshot.coverage,days:days.map(spent_on=>({spent_on,items:grouped.get(spent_on)}))},now);
}
