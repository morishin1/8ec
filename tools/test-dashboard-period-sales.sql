-- 開発DB用。日本時間の元日をまたぐ週と月を独立して検証する。
begin;
set local timezone = 'UTC';

insert into public.inventory_items (id, name, status, sold_price) values
  ('TEST-PERIOD-MON', '週の初日', '売却済', 100),
  ('TEST-PERIOD-YEAR', '年始に再販売', '売却済', 250),
  ('TEST-PERIOD-NEXT', '翌週の売却', '売却済', 500);

insert into public.inventory_transactions (ref_kind, ref_id, action, occurred_at) values
  ('item', 'TEST-PERIOD-MON', '売却',     '2008-12-28T15:00:00Z'),
  ('item', 'TEST-PERIOD-YEAR', '売却',    '2008-12-31T14:59:58Z'),
  ('item', 'TEST-PERIOD-YEAR', '売却取消','2008-12-31T14:59:59Z'),
  ('item', 'TEST-PERIOD-YEAR', '売却',    '2008-12-31T15:00:00Z'),
  ('item', 'TEST-PERIOD-NEXT', '売却',    '2009-01-04T15:00:00Z');

do $test$
declare
  s jsonb := public.inv_dashboard_period_stats('2009-01-01');
begin
  if (s->'week') is distinct from jsonb_build_object(
      'start_date','2008-12-29', 'end_date','2009-01-04',
      'sales',350, 'count',2, 'missing_price',0)
     or (s->>'sales_sale')::numeric is distinct from 750
     or (s->>'sold_count')::int is distinct from 2 then
    raise exception '週・月の売上または販売台数が一致しません: %', s;
  end if;
end $test$;
rollback;
