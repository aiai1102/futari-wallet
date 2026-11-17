-- Balance-only migration. Apply only after production approval.
-- Standalone: does not require bank transactions or sync-run tables.
begin;
create table if not exists public.wallet_bank_balances (
 account_key text primary key check(account_key='v_neobank_shared'),
 balance_yen bigint not null check(balance_yen between -1000000000000 and 1000000000000),
 observed_on date, queried_on date,
 synced_at timestamptz not null default now(),
 source text not null default 'money_forward_me' check(source='money_forward_me')
);
alter table public.wallet_bank_balances add column if not exists queried_on date;
-- Do not invent an observation date for inquiry-only data. Existing values are retained.
alter table public.wallet_bank_balances alter column observed_on drop not null;
alter table public.wallet_bank_balances enable row level security;
revoke all on public.wallet_bank_balances from public, anon, authenticated;
grant select,insert,update on public.wallet_bank_balances to service_role;
create function public.wallet_sync_bank_balance(payload jsonb) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare changed integer;
begin
 if payload->>'account_name' is distinct from 'V NEOBANK（共有口座）'
    or payload->>'institution_name' is distinct from 'ドコモＳＭＴＢネット銀行'
    or payload->>'queried_on' is null or payload->>'balance_yen' is null then
   raise exception 'Invalid balance account';
 end if;
 insert into public.wallet_bank_balances(account_key,balance_yen,queried_on,observed_on)
 values('v_neobank_shared',(payload->>'balance_yen')::bigint,(payload->>'queried_on')::date,null)
 on conflict(account_key) do update set balance_yen=excluded.balance_yen,queried_on=excluded.queried_on,observed_on=null,synced_at=now()
 where excluded.queried_on >= coalesce(wallet_bank_balances.queried_on,wallet_bank_balances.observed_on,'0001-01-01'::date);
 get diagnostics changed=row_count;
 return jsonb_build_object('success',true,'updated',changed=1);
end;
$$;
revoke all on function public.wallet_sync_bank_balance(jsonb) from public, anon, authenticated;
grant execute on function public.wallet_sync_bank_balance(jsonb) to service_role;
commit;
