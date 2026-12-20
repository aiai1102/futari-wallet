-- Overrides are app-owned: never mutate the authoritative ME statement items.
begin;
create table public.wallet_statement_edits (
 spent_on date not null,
 statement_type text not null check(statement_type in ('expense','income')),
 amount_yen bigint not null check(amount_yen between 1 and 1000000000000),
 source_description text not null check(length(btrim(source_description)) between 1 and 1000),
 key_hash bytea not null check(key_hash=sha256(convert_to(source_description,'UTF8'))),
 display_name text not null check(length(display_name)<=80),
 memo text not null check(length(memo)<=300),
 updated_at timestamptz not null default now(),
 check(display_name <> '' or memo <> ''),
 primary key(spent_on,statement_type,amount_yen,key_hash)
);
-- Range/pagination index for the only list query.
create index wallet_statement_edits_listing on public.wallet_statement_edits(spent_on,key_hash,statement_type,amount_yen);
alter table public.wallet_statement_edits enable row level security;
revoke all on table public.wallet_statement_edits from public,anon,authenticated;
grant select,insert,update,delete on table public.wallet_statement_edits to service_role;

create function public.wallet_change_statement_edit(
 p_day date,p_type text,p_amount bigint,p_description text,p_name text,p_memo text,p_delete boolean
) returns boolean language plpgsql security invoker set search_path=pg_catalog,public,pg_temp as $$
declare
 day_items jsonb;
 matched integer;
 changed integer;
begin
 if p_day is null or p_type is null or p_type not in ('expense','income')
 or p_amount is null or p_amount not between 1 and 1000000000000
 or p_description is null or length(btrim(p_description)) not between 1 and 1000
 or p_name is null or length(p_name)>80 or p_memo is null or length(p_memo)>300
 or p_delete is null or (not p_delete and p_name='' and p_memo='') then
   return false;
 end if;
 -- Lock the same source row that the synchronizer updates; identity check and
 -- override enrollment are atomic even if bank synchronization is concurrent.
 select items into day_items from public.wallet_bank_statement_days
 where account_key='v_neobank_shared' and spent_on=p_day for update;
 if not found then return false; end if;
 select count(*) into matched from jsonb_array_elements(day_items) as entry(item)
 where item->>'type'=p_type and item->>'description'=p_description and item->'amount_yen'=to_jsonb(p_amount);
 if matched <> 1 then return false; end if;
 if p_delete then
   delete from public.wallet_statement_edits
    where spent_on=p_day and statement_type=p_type and amount_yen=p_amount
    and key_hash=sha256(convert_to(p_description,'UTF8')) and source_description=p_description;
   return true;
 end if;
 insert into public.wallet_statement_edits(spent_on,statement_type,amount_yen,source_description,key_hash,display_name,memo)
 values(p_day,p_type,p_amount,p_description,sha256(convert_to(p_description,'UTF8')),p_name,p_memo)
 on conflict(spent_on,statement_type,amount_yen,key_hash) do update
 set display_name=excluded.display_name,memo=excluded.memo,updated_at=now()
 where wallet_statement_edits.source_description=excluded.source_description;
 get diagnostics changed=row_count;
 return changed=1;
end $$;
revoke all on function public.wallet_change_statement_edit(date,text,bigint,text,text,text,boolean)
 from public,anon,authenticated;
grant execute on function public.wallet_change_statement_edit(date,text,bigint,text,text,text,boolean)
 to service_role;
commit;
