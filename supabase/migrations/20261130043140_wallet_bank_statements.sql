-- Additional tables only. Does not read/write budgets, settings, manual history or balances.
begin;
create table public.wallet_bank_statement_days (
 account_key text not null check(account_key='v_neobank_shared'),
 spent_on date not null,
 retrieved_at timestamptz not null,
 items jsonb not null check(jsonb_typeof(items)='array' and jsonb_array_length(items)<=500),
 updated_at timestamptz not null default now(),
 primary key(account_key,spent_on)
);
create table public.wallet_bank_statement_versions (
 account_key text not null check(account_key='v_neobank_shared'),
 spent_on date not null,
 retrieved_at timestamptz not null,
 items jsonb not null check(jsonb_typeof(items)='array'),
 recorded_at timestamptz not null default now(),
 primary key(account_key,spent_on,retrieved_at)
);
alter table public.wallet_bank_statement_days enable row level security;
alter table public.wallet_bank_statement_versions enable row level security;
revoke all on public.wallet_bank_statement_days,public.wallet_bank_statement_versions from public,anon,authenticated;
grant select,insert,update on public.wallet_bank_statement_days to service_role;
grant select,insert on public.wallet_bank_statement_versions to service_role;

create function public.wallet_sync_bank_statements(payload jsonb) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare
 d jsonb; previous public.wallet_bank_statement_days%rowtype;
 fetched timestamptz:=(payload->>'retrieved_at')::timestamptz;
 first_day date:=(payload->'coverage'->>'from')::date;
 last_day date:=(payload->'coverage'->>'to')::date;
 expected date; changed integer:=0; stale integer:=0; accepted integer:=0;
begin
 if payload->>'account_name' is distinct from 'V NEOBANK（共有口座）'
 or payload->>'institution_name' is distinct from 'ドコモＳＭＴＢネット銀行'
 or payload->'coverage'->>'complete' is distinct from 'true'
 or first_day is null or last_day is null or first_day>last_day or last_day-first_day>92
 or fetched is null or fetched<now()-interval '5 minutes' or fetched>now()+interval '30 seconds'
 or last_day>=(fetched at time zone 'Asia/Tokyo')::date
 or jsonb_typeof(payload->'days') is distinct from 'array'
 or jsonb_array_length(payload->'days')<>last_day-first_day+1 then
 raise exception 'Invalid statement coverage'; end if;
 perform pg_advisory_xact_lock(1463897164,2);
 expected:=first_day;
 for d in select value from jsonb_array_elements(payload->'days') loop
  if (d->>'spent_on')::date is distinct from expected or jsonb_typeof(d->'items') is distinct from 'array'
   or jsonb_array_length(d->'items')>500 then raise exception 'Invalid statement day'; end if;
  if exists(select 1 from jsonb_array_elements(d->'items') t where
   jsonb_typeof(t->'description') is distinct from 'string' or length(btrim(t->>'description'))=0 or length(t->>'description')>1000
   or t->>'type' is null or t->>'type' not in ('income','expense')
   or jsonb_typeof(t->'amount_yen') is distinct from 'number'
   or (t->>'amount_yen')::numeric<>trunc((t->>'amount_yen')::numeric)
   or (t->>'amount_yen')::numeric<=0 or (t->>'amount_yen')::numeric>1000000000000) then raise exception 'Invalid statement item'; end if;
  select * into previous from public.wallet_bank_statement_days where account_key='v_neobank_shared' and spent_on=expected;
  if found and previous.retrieved_at>fetched then stale:=stale+1;
  elsif found and previous.retrieved_at=fetched and previous.items<>d->'items' then
   raise exception 'Conflicting statement snapshot' using errcode='23505';
  else
   if previous.spent_on is null or previous.items<>d->'items' then
    insert into public.wallet_bank_statement_versions(account_key,spent_on,retrieved_at,items)
     values('v_neobank_shared',expected,fetched,d->'items');
    changed:=changed+1;
   end if;
   insert into public.wallet_bank_statement_days(account_key,spent_on,retrieved_at,items)
    values('v_neobank_shared',expected,fetched,d->'items')
    on conflict(account_key,spent_on) do update set retrieved_at=excluded.retrieved_at,items=excluded.items,
      updated_at=case when wallet_bank_statement_days.items<>excluded.items then now() else wallet_bank_statement_days.updated_at end;
   accepted:=accepted+1;
  end if;
  expected:=expected+1;
 end loop;
 return jsonb_build_object('success',true,'accepted_days',accepted,'changed_days',changed,'stale_days',stale);
end;
$$;
revoke all on function public.wallet_sync_bank_statements(jsonb) from public,anon,authenticated;
grant execute on function public.wallet_sync_bank_statements(jsonb) to service_role;
commit;
