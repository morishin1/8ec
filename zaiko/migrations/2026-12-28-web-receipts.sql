-- Read the existing submissions under the caller's existing table policies.
create or replace view public.inv_web_receipts
with (security_invoker = true, security_barrier = true) as
select 'contact'::text as kind, id::text as receipt_id, created_at,
       coalesce(inquiry_type, 'お問い合わせ') as subject, company, name as customer_name,
       status, email, phone, message
  from public.contact_submissions
 where public.inv_is_admin() and source in ('top','buy','rent','pc','cloud','ai-dev','company','general')
union all
select 'deal', id::text, created_at,
       concat_ws('・', '見積依頼', nullif(want, ''), nullif(product_code,'')),
       company, customer_name, status, email, phone, message
  from public.inventory_deals where public.inv_is_admin()
union all
select 'rental', id::text, created_at,
       concat_ws('・','レンタル申込',nullif(product_code,''),qty::text || '台'),
       company, customer_name, status, email, phone, message
  from public.inventory_rental_requests where public.inv_is_admin() and deal_id is null;

revoke all on public.inv_web_receipts from public, anon, authenticated;
grant select on public.inv_web_receipts to authenticated;

-- A failed attempt must never consume the customer's next attempt.
alter table public.inventory_rental_requests add column if not exists submission_fingerprint text;
create index if not exists inventory_rental_request_fingerprint_idx
  on public.inventory_rental_requests(submission_fingerprint, created_at desc)
  where submission_fingerprint is not null;

create or replace function public.inv_rental_request_submit_once(
  p_fingerprint text, p_codes text[], p_name text, p_qty integer, p_company text,
  p_email text, p_phone text, p_start date, p_months integer, p_office boolean,
  p_message text, p_conditions jsonb
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  prev record;
  result jsonb;
begin
  if p_fingerprint is not null then
    perform pg_advisory_xact_lock(hashtextextended('8ec/rental/' || p_fingerprint, 0));
    select id, qty into prev from public.inventory_rental_requests
     where submission_fingerprint = p_fingerprint and created_at > now() - interval '10 minutes'
     order by created_at desc limit 1;
    if found then
      return jsonb_build_object('request_id', prev.id, 'qty', prev.qty, 'already', true);
    end if;
  end if;
  result := public.inv_rental_request_create(p_codes,p_name,p_qty,p_company,p_email,p_phone,
                                            p_start,p_months,p_office,p_message,p_conditions);
  if p_fingerprint is not null then
    update public.inventory_rental_requests set submission_fingerprint = p_fingerprint
     where id = (result->>'request_id')::bigint;
  end if;
  return result;
end;
$$;
revoke all on function public.inv_rental_request_submit_once(text,text[],text,integer,text,text,text,date,integer,boolean,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.inv_rental_request_submit_once(text,text[],text,integer,text,text,text,date,integer,boolean,text,jsonb)
  to service_role;
