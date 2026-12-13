create or replace function public.admin_referral_dashboard(
  p_page integer default 1,
  p_page_size integer default 50,
  p_status text default 'all',
  p_search text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_config public.referral_bonus_config%rowtype;
  v_kpis jsonb;
  v_ledger jsonb;
  v_total bigint;
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
begin
  if p_page is null or p_page < 1 or p_page > 10000
     or p_page_size is null or p_page_size < 1 or p_page_size > 100 then
    raise exception 'Invalid referral dashboard page.' using errcode = '22023';
  end if;
  if p_status is null or p_status not in ('all', 'no_deposit', 'pending_live_balance', 'credited', 'voided') then
    raise exception 'Invalid referral status filter.' using errcode = '22023';
  end if;
  if length(coalesce(v_search, '')) > 120 then
    raise exception 'Referral search is too long.' using errcode = '22023';
  end if;

  select * into v_config
  from public.referral_bonus_config
  where id = 1;
  if not found then
    raise exception 'Referral bonus configuration is missing.';
  end if;

  select jsonb_build_object(
    'active_referrers', (
      select count(distinct referrer_id)
      from public.referrals
      where status = 'active'
    ),
    'referred_signups', (
      select count(distinct referred_user_id)
      from public.referrals
    ),
    'qualifying_deposits', (
      select count(*)
      from public.referral_bonus_ledger
      where status = 'credited'
    ),
    'bonus_coins_issued', (
      select coalesce(sum(bonus_coins_credited), 0)
      from public.referral_bonus_ledger
      where status = 'credited'
    )
  ) into v_kpis;

  with filtered as (
    select
      coalesce(ledger.id, referrals.id) as id,
      referrals.id as referral_id,
      ledger.deposit_transaction_id,
      referrals.referrer_id,
      coalesce(nullif(referrer.email, ''), nullif(referrer.phone, ''), referrals.referrer_id::text) as referrer_label,
      referrals.referred_user_id,
      coalesce(nullif(referred.email, ''), nullif(referred.phone, ''), referrals.referred_user_id::text) as referred_user_label,
      ledger.qualifying_deposit_coins,
      ledger.bonus_percent,
      ledger.bonus_coins_credited,
      case when ledger.id is null then 'no_deposit' else ledger.status end as status,
      coalesce(ledger.created_at, referrals.created_at) as created_at,
      ledger.credited_at,
      ledger.void_reason,
      referrals.status as referral_status
    from public.referrals as referrals
    join auth.users as referrer on referrer.id = referrals.referrer_id
    join auth.users as referred on referred.id = referrals.referred_user_id
    left join public.referral_bonus_ledger as ledger on ledger.referral_id = referrals.id
    where (
        p_status = 'all'
        or (p_status = 'no_deposit' and ledger.id is null)
        or ledger.status = p_status
      )
      and (
        v_search is null
        or referrals.referrer_id::text ilike '%' || v_search || '%'
        or referrals.referred_user_id::text ilike '%' || v_search || '%'
        or referrer.email ilike '%' || v_search || '%'
        or referrer.phone ilike '%' || v_search || '%'
        or referred.email ilike '%' || v_search || '%'
        or referred.phone ilike '%' || v_search || '%'
        or referrals.referral_code ilike '%' || v_search || '%'
      )
  ),
  page_rows as (
    select * from filtered
    order by created_at desc, id desc
    limit p_page_size
    offset (p_page - 1) * p_page_size
  )
  select
    (select count(*) from filtered),
    coalesce((select jsonb_agg(to_jsonb(page_rows)) from page_rows), '[]'::jsonb)
  into v_total, v_ledger;

  return jsonb_build_object(
    'kpis', v_kpis,
    'config', to_jsonb(v_config),
    'ledger', v_ledger,
    'total', v_total,
    'page', p_page,
    'pageSize', p_page_size
  );
end;
$$;
