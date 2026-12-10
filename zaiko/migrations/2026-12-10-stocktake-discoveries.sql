-- A discovery is a note, never a stock adjustment. Append-only revisions.
create table public.inventory_discoveries (
  id uuid not null, revision integer not null check (revision>0),
  stocktake_id bigint not null references public.inventory_stocktakes(id),
  name text not null check (length(btrim(name)) between 1 and 160),
  model text not null check(length(model)<=120),
  part text not null check(length(part)<=120),
  place text not null check(length(btrim(place)) between 1 and 180),
  note text not null check(length(note)<=800),
  photo text check(length(photo)<350000 and photo ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$'),
  matched_item_id text references public.inventory_items(id),
  actor uuid not null, recorded_at timestamptz not null default now(),
  primary key(id,revision)
);
create index inventory_discoveries_run on public.inventory_discoveries(stocktake_id,recorded_at desc);
alter table public.inventory_discoveries enable row level security;
revoke all on public.inventory_discoveries from public,anon,authenticated;
grant select on public.inventory_discoveries to authenticated;
create policy warehouse_notes on public.inventory_discoveries for select to authenticated using (public.inv_can_edit());
create function public.inv_save_discovery(p_id uuid,p_run bigint,p_revision integer,p_fields jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare prev public.inventory_discoveries; run_status text; matched text := nullif(btrim(p_fields->>'matched'),'');
begin
  if auth.uid() is null or public.inv_can_edit() is not true then raise exception 'warehouse access required' using errcode='42501'; end if;
  select status into strict run_status from public.inventory_stocktakes where id=p_run for update;
  select * into prev from public.inventory_discoveries where id=p_id order by revision desc limit 1;
  if p_revision is distinct from coalesce(prev.revision,0) or (prev.id is not null and prev.stocktake_id<>p_run)
    then raise exception 'revision conflict'; end if;
  if p_revision=0 and run_status<>'open' then raise exception 'stocktake closed'; end if;
  if matched is not null then
    perform pg_advisory_xact_lock(hashtextextended(matched,p_run));
    if exists(select 1 from public.inventory_discoveries d where d.stocktake_id=p_run and d.matched_item_id=matched and d.id<>p_id
      and not exists(select from public.inventory_discoveries n where n.id=d.id and n.revision>d.revision)) then raise exception 'already matched'; end if;
  end if;
  insert into public.inventory_discoveries(id,revision,stocktake_id,name,model,part,place,note,photo,matched_item_id,actor)
    values(p_id,p_revision+1,p_run,btrim(p_fields->>'name'),coalesce(p_fields->>'model',''),coalesce(p_fields->>'part',''),
    btrim(p_fields->>'place'),coalesce(p_fields->>'note',''),coalesce(p_fields->>'photo',prev.photo),matched,auth.uid());
  return p_revision+1;
end $$;
revoke all on function public.inv_save_discovery(uuid,bigint,integer,jsonb) from public,anon;
grant execute on function public.inv_save_discovery(uuid,bigint,integer,jsonb) to authenticated;
notify pgrst,'reload schema';
