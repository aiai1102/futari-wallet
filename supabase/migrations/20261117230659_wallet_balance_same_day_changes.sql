-- Allow changed balances on the same inquiry day; identical repeats and older dates are skipped.
begin;
create or replace function public.wallet_sync_bank_balance(payload jsonb) returns jsonb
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
 where excluded.queried_on > coalesce(wallet_bank_balances.queried_on,wallet_bank_balances.observed_on,'0001-01-01'::date)
    or (excluded.queried_on = coalesce(wallet_bank_balances.queried_on,wallet_bank_balances.observed_on)
        and excluded.balance_yen is distinct from wallet_bank_balances.balance_yen);
 get diagnostics changed=row_count;
 return jsonb_build_object('success',true,'updated',changed=1);
end;
$$;
commit;
