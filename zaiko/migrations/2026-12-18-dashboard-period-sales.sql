-- 管理者ダッシュボードの販売売上。週と月がまたがる場合も各期間を独立して集計する。
create or replace function public.inv_dashboard_period_stats(p_day date default null)
returns jsonb
language plpgsql stable security invoker
set search_path = pg_catalog, public
set timezone = 'Asia/Tokyo'
as $$
declare
  report_day date := coalesce(p_day, current_date);
  week_start date := date_trunc('week', report_day::timestamp)::date;
  month_start date := date_trunc('month', report_day::timestamp)::date;
  weekly jsonb;
begin
  if not coalesce(public.inv_can_maintain(), false) then
    raise exception '売上の閲覧には管理者権限が必要です' using errcode = '42501';
  end if;

  with sold as (
    select distinct on (i.id) i.id, i.sold_price
      from public.inventory_transactions t
      join public.inventory_items i on i.id = t.ref_id
     where t.ref_kind = 'item' and t.action = '売却'
       and t.occurred_at >= week_start::timestamptz
       and t.occurred_at < (week_start + 7)::timestamptz
       and public.inv_sale_is_active(i.id, t.occurred_at, t.id)
     order by i.id, t.occurred_at desc, t.id desc
  )
  select jsonb_build_object(
    'sales', coalesce(sum(sold_price), 0),
    'count', count(*),
    'missing_price', count(*) filter (where coalesce(sold_price, 0) <= 0),
    'start_date', week_start,
    'end_date', week_start + 6
  ) into weekly from sold;

  return public.inv_dashboard_stats(report_day) || jsonb_build_object(
    'week', weekly,
    'month_start', month_start,
    'month_end', (month_start + interval '1 month')::date - 1
  );
end;
$$;
revoke all on function public.inv_dashboard_period_stats(date) from public, anon, service_role;
grant execute on function public.inv_dashboard_period_stats(date) to authenticated;
