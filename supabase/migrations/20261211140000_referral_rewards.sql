create table if not exists public.user_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  referred_by_user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (user_id is distinct from referred_by_user_id)
);

create index if not exists user_profiles_referred_by_idx
  on public.user_profiles (referred_by_user_id);

alter table public.user_profiles enable row level security;
revoke all on public.user_profiles from public, anon, authenticated;
grant select on public.user_profiles to authenticated;
grant all on public.user_profiles to service_role;

drop policy if exists "Active users can read their own profile" on public.user_profiles;
create policy "Active users can read their own profile"
  on public.user_profiles for select
  to authenticated
  using (auth.uid() = user_id and public.current_user_account_is_active());

alter table public.referrals
  add column if not exists status text not null default 'active'
    check (status in ('active', 'flagged', 'revoked')),
  add column if not exists status_reason text,
  add column if not exists updated_by uuid references auth.users (id),
  add column if not exists updated_at timestamptz not null default now();

insert into public.user_profiles (user_id, referred_by_user_id)
select users.id, referrals.referrer_id
from auth.users as users
left join public.referrals as referrals
  on referrals.referred_user_id = users.id
 and referrals.referrer_id <> users.id
on conflict (user_id) do update
set referred_by_user_id = coalesce(
      public.user_profiles.referred_by_user_id,
      excluded.referred_by_user_id
    ),
    updated_at = now();

create or replace function public.prevent_referral_cycle()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_cycle boolean;
begin
  if new.referrer_id = new.referred_user_id then
    raise exception 'A user cannot refer themselves.' using errcode = '23514';
  end if;

  perform pg_advisory_xact_lock(197733, 1);

  with recursive ancestors(user_id) as (
    select new.referrer_id
    union
    select referrals.referrer_id
    from public.referrals as referrals
    join ancestors on referrals.referred_user_id = ancestors.user_id
    where referrals.id is distinct from new.id
  )
  select exists (
    select 1 from ancestors where user_id = new.referred_user_id
  ) into v_cycle;

  if v_cycle then
    raise exception 'Circular referrals are not allowed.' using errcode = '23514';
  end if;

  return new;
end;
$$;

drop trigger if exists prevent_referral_cycle_before_insert on public.referrals;
create trigger prevent_referral_cycle_before_insert
  before insert on public.referrals
  for each row execute function public.prevent_referral_cycle();

drop trigger if exists prevent_referral_cycle_before_update on public.referrals;
create trigger prevent_referral_cycle_before_update
  before update of referrer_id, referred_user_id on public.referrals
  for each row execute function public.prevent_referral_cycle();

revoke all on function public.prevent_referral_cycle() from public, anon, authenticated;

create or replace function public.handle_new_user_referral()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text;
  v_referral_code text;
  v_referrer_id uuid;
begin
  loop
    v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16));
    insert into public.referral_codes (user_id, code)
    values (new.id, v_code)
    on conflict do nothing;
    exit when found or exists (
      select 1 from public.referral_codes where user_id = new.id
    );
  end loop;

  insert into public.user_profiles (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  v_referral_code := upper(trim(coalesce(new.raw_user_meta_data->>'referral_code', '')));
  if v_referral_code ~ '^[A-F0-9]{16}$' then
    select user_id into v_referrer_id
    from public.referral_codes
    where code = v_referral_code;

    if found and v_referrer_id <> new.id then
      insert into public.referrals (referrer_id, referred_user_id, referral_code)
      values (v_referrer_id, new.id, v_referral_code)
      on conflict (referred_user_id) do nothing;

      if found then
        update public.user_profiles
        set referred_by_user_id = v_referrer_id,
            updated_at = now()
        where user_id = new.id
          and referred_by_user_id is null;
      end if;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.handle_new_user_referral() from public, anon, authenticated;

create table if not exists public.referral_bonus_config (
  id smallint primary key default 1 check (id = 1),
  bonus_percent numeric(5, 2) not null default 10
    check (bonus_percent >= 0 and bonus_percent <= 50),
  max_bonus_per_deposit numeric(14, 2) default 1000
    check (max_bonus_per_deposit is null or (max_bonus_per_deposit >= 0 and mod(max_bonus_per_deposit, 10) = 0)),
  max_bonus_per_referred_user numeric(14, 2) default 2000
    check (max_bonus_per_referred_user is null or (max_bonus_per_referred_user >= 0 and mod(max_bonus_per_referred_user, 10) = 0)),
  max_bonus_per_referrer numeric(14, 2) default 10000
    check (max_bonus_per_referrer is null or (max_bonus_per_referrer >= 0 and mod(max_bonus_per_referrer, 10) = 0)),
  updated_by uuid references auth.users (id),
  updated_at timestamptz not null default now()
);

insert into public.referral_bonus_config (id)
values (1)
on conflict (id) do nothing;

create table if not exists public.referral_bonus_ledger (
  id uuid primary key default gen_random_uuid(),
  deposit_transaction_id uuid not null unique
    references public.coin_purchases (id) on delete cascade,
  referral_id uuid not null references public.referrals (id) on delete cascade,
  referrer_id uuid not null references auth.users (id) on delete cascade,
  referred_user_id uuid not null references auth.users (id) on delete cascade,
  qualifying_deposit_coins numeric(14, 2) not null check (qualifying_deposit_coins > 0),
  bonus_percent numeric(5, 2) not null default 0
    check (bonus_percent >= 0 and bonus_percent <= 50),
  bonus_coins_credited numeric(14, 2) not null default 0
    check (bonus_coins_credited >= 0),
  status text not null default 'pending_live_balance'
    check (status in ('pending_live_balance', 'credited', 'voided')),
  void_reason text,
  created_at timestamptz not null default now(),
  credited_at timestamptz,
  voided_at timestamptz,
  check (
    (status = 'credited' and credited_at is not null and voided_at is null)
    or (status = 'pending_live_balance' and credited_at is null and voided_at is null)
    or (status = 'voided' and credited_at is null and voided_at is not null)
  )
);

create index if not exists referral_bonus_ledger_status_created_idx
  on public.referral_bonus_ledger (status, created_at desc);
create index if not exists referral_bonus_ledger_referrer_status_idx
  on public.referral_bonus_ledger (referrer_id, status);
create index if not exists referral_bonus_ledger_referred_status_idx
  on public.referral_bonus_ledger (referred_user_id, status);

create table if not exists public.referral_admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid not null references auth.users (id),
  referral_id uuid references public.referrals (id) on delete set null,
  action text not null check (action in ('configuration_updated', 'flagged', 'unflagged', 'revoked')),
  reason text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists referral_admin_audit_created_idx
  on public.referral_admin_audit_log (created_at desc);

alter table public.referral_bonus_config enable row level security;
alter table public.referral_bonus_ledger enable row level security;
alter table public.referral_admin_audit_log enable row level security;

revoke all on public.referral_bonus_config, public.referral_bonus_ledger, public.referral_admin_audit_log
  from public, anon, authenticated;
grant all on public.referral_bonus_config, public.referral_bonus_ledger, public.referral_admin_audit_log
  to service_role;

create or replace function public.create_referral_ledger_for_purchase()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_referral public.referrals%rowtype;
begin
  select referrals.* into v_referral
  from public.referrals as referrals
  join public.user_profiles as profiles
    on profiles.user_id = referrals.referred_user_id
   and profiles.referred_by_user_id = referrals.referrer_id
  where referrals.referred_user_id = new.user_id
  for share of referrals;

  if found then
    insert into public.referral_bonus_ledger (
      deposit_transaction_id,
      referral_id,
      referrer_id,
      referred_user_id,
      qualifying_deposit_coins,
      status,
      void_reason,
      voided_at
    ) values (
      new.id,
      v_referral.id,
      v_referral.referrer_id,
      new.user_id,
      new.coins,
      case when v_referral.status = 'active' then 'pending_live_balance' else 'voided' end,
      case when v_referral.status = 'active' then null else 'Referral is not active.' end,
      case when v_referral.status = 'active' then null else now() end
    )
    on conflict (deposit_transaction_id) do nothing;
  end if;

  return new;
end;
$$;

drop trigger if exists create_referral_ledger_after_purchase_insert on public.coin_purchases;
create trigger create_referral_ledger_after_purchase_insert
  after insert on public.coin_purchases
  for each row execute function public.create_referral_ledger_for_purchase();

revoke all on function public.create_referral_ledger_for_purchase() from public, anon, authenticated;

create or replace function public.void_referral_ledger_for_failed_purchase()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.referral_bonus_ledger
  set status = 'voided',
      void_reason = 'Deposit failed before live balance credit.',
      voided_at = now()
  where deposit_transaction_id = new.id
    and status = 'pending_live_balance';
  return new;
end;
$$;

drop trigger if exists void_referral_ledger_after_purchase_failure on public.coin_purchases;
create trigger void_referral_ledger_after_purchase_failure
  after update of status on public.coin_purchases
  for each row
  when (old.status = 'pending' and new.status = 'failed')
  execute function public.void_referral_ledger_for_failed_purchase();

revoke all on function public.void_referral_ledger_for_failed_purchase() from public, anon, authenticated;

insert into public.referral_bonus_ledger (
  deposit_transaction_id,
  referral_id,
  referrer_id,
  referred_user_id,
  qualifying_deposit_coins,
  status,
  void_reason,
  voided_at
)
select
  purchases.id,
  referrals.id,
  referrals.referrer_id,
  purchases.user_id,
  purchases.coins,
  case when referrals.status = 'active' then 'pending_live_balance' else 'voided' end,
  case when referrals.status = 'active' then null else 'Referral is not active.' end,
  case when referrals.status = 'active' then null else now() end
from public.coin_purchases as purchases
join public.user_profiles as profiles
  on profiles.user_id = purchases.user_id
join public.referrals as referrals
  on referrals.referred_user_id = profiles.user_id
 and referrals.referrer_id = profiles.referred_by_user_id
where purchases.status = 'pending'
on conflict (deposit_transaction_id) do nothing;

drop function if exists public.credit_coin_purchase(text, bigint, text);

create function public.credit_coin_purchase(
  p_reference text,
  p_amount_minor bigint,
  p_currency text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_purchase public.coin_purchases%rowtype;
  v_wallet public.coin_wallets%rowtype;
  v_referrer_wallet public.coin_wallets%rowtype;
  v_referral public.referrals%rowtype;
  v_ledger public.referral_bonus_ledger%rowtype;
  v_config public.referral_bonus_config%rowtype;
  v_coins numeric(14, 2);
  v_welcome_bonus numeric(14, 2) := 0;
  v_referral_bonus numeric(14, 2) := 0;
  v_referrer_bonus_total numeric(14, 2) := 0;
  v_referred_bonus_total numeric(14, 2) := 0;
  v_bonus_balance numeric(14, 2);
  v_bonus_award numeric(14, 2);
  v_bonus_wager_total numeric(14, 2);
  v_bonus_wager_remaining numeric(14, 2);
  v_bonus_expires_at timestamptz;
  v_bonus_capacity numeric(14, 2);
begin
  select * into v_purchase
  from public.coin_purchases
  where reference = p_reference
  for update;

  if not found then
    raise exception 'Purchase reference not found';
  end if;

  if v_purchase.status = 'paid' then
    select * into v_wallet
    from public.coin_wallets
    where user_id = v_purchase.user_id;
    return jsonb_build_object(
      'wallet', to_jsonb(v_wallet),
      'already_credited', true
    );
  end if;

  if p_amount_minor is null
     or p_currency is null
     or v_purchase.status <> 'pending'
     or v_purchase.amount_minor <> p_amount_minor
     or v_purchase.currency <> p_currency then
    raise exception 'Purchase details do not match';
  end if;

  v_coins := v_purchase.coins;

  insert into public.coin_wallets (user_id)
  values (v_purchase.user_id)
  on conflict (user_id) do nothing;

  select * into v_wallet
  from public.coin_wallets
  where user_id = v_purchase.user_id
  for update;

  if not v_wallet.welcome_bonus_claimed then
    v_welcome_bonus := least(v_coins, 5000)::numeric(14, 2);
  end if;

  v_bonus_balance := v_wallet.bonus_balance;
  v_bonus_award := v_wallet.bonus_award;
  v_bonus_wager_total := v_wallet.bonus_wager_total;
  v_bonus_wager_remaining := v_wallet.bonus_wager_remaining;
  v_bonus_expires_at := v_wallet.bonus_expires_at;

  if v_welcome_bonus > 0 then
    if v_bonus_expires_at is null or v_bonus_expires_at <= now() then
      v_bonus_balance := 0;
      v_bonus_award := 0;
      v_bonus_wager_total := 0;
      v_bonus_wager_remaining := 0;
      v_bonus_expires_at := null;
    end if;
    v_bonus_capacity := greatest(0, least(
      999999999999.99 - v_bonus_balance,
      999999999999.99 - v_bonus_award,
      (999999999999.99 - v_bonus_wager_total) / 10,
      (999999999999.99 - v_bonus_wager_remaining) / 10
    ));
    v_welcome_bonus := least(v_welcome_bonus, floor(v_bonus_capacity / 10) * 10);
    v_bonus_balance := v_bonus_balance + v_welcome_bonus;
    v_bonus_award := v_bonus_award + v_welcome_bonus;
    v_bonus_wager_total := v_bonus_wager_total + v_welcome_bonus * 10;
    v_bonus_wager_remaining := v_bonus_wager_remaining + v_welcome_bonus * 10;
    v_bonus_expires_at := greatest(
      coalesce(v_bonus_expires_at, now()),
      now() + interval '7 days'
    );
  end if;

  if v_bonus_balance > 999999999999.99
     or v_bonus_award > 999999999999.99
     or v_bonus_wager_total > 999999999999.99
     or v_bonus_wager_remaining > 999999999999.99 then
    raise exception 'The wallet bonus limit was exceeded.' using errcode = '22003';
  end if;

  update public.coin_wallets
  set balance = balance + v_coins,
      bonus_balance = v_bonus_balance,
      bonus_award = v_bonus_award,
      bonus_wager_total = v_bonus_wager_total,
      bonus_wager_remaining = v_bonus_wager_remaining,
      bonus_expires_at = v_bonus_expires_at,
      welcome_bonus_claimed = welcome_bonus_claimed or v_welcome_bonus > 0,
      revision = revision + 1,
      updated_at = now()
  where user_id = v_purchase.user_id
  returning * into v_wallet;

  update public.coin_purchases
  set status = 'paid',
      bonus_awarded = v_welcome_bonus,
      paid_at = now()
  where id = v_purchase.id;

  select * into v_referral
  from public.referrals
  where referred_user_id = v_purchase.user_id
  for update;

  if found then
    insert into public.referral_bonus_ledger (
      deposit_transaction_id,
      referral_id,
      referrer_id,
      referred_user_id,
      qualifying_deposit_coins,
      status,
      void_reason,
      voided_at
    ) values (
      v_purchase.id,
      v_referral.id,
      v_referral.referrer_id,
      v_purchase.user_id,
      v_coins,
      case when v_referral.status = 'active' then 'pending_live_balance' else 'voided' end,
      case when v_referral.status = 'active' then null else 'Referral is not active.' end,
      case when v_referral.status = 'active' then null else now() end
    )
    on conflict (deposit_transaction_id) do nothing;

    select * into v_ledger
    from public.referral_bonus_ledger
    where deposit_transaction_id = v_purchase.id
    for update;

    if not found then
      raise exception 'Referral bonus ledger record is missing.';
    end if;
    if v_ledger.referral_id <> v_referral.id
       or v_ledger.referrer_id <> v_referral.referrer_id
       or v_ledger.referred_user_id <> v_purchase.user_id then
      raise exception 'Referral bonus ledger does not match the deposit attribution.';
    end if;
    if v_ledger.status = 'credited' then
      raise exception 'Referral bonus is already credited for an unpaid deposit.';
    end if;

    if v_ledger.status = 'pending_live_balance'
       and v_referral.status = 'active' then
      insert into public.coin_wallets (user_id)
      values (v_referral.referrer_id)
      on conflict (user_id) do nothing;

      select * into v_referrer_wallet
      from public.coin_wallets
      where user_id = v_referral.referrer_id
      for update;

      select * into v_config
      from public.referral_bonus_config
      where id = 1;
      if not found then
        raise exception 'Referral bonus configuration is missing.';
      end if;

      v_referral_bonus := round((v_coins * v_config.bonus_percent / 100) / 10) * 10;
      if v_config.max_bonus_per_deposit is not null then
        v_referral_bonus := least(v_referral_bonus, v_config.max_bonus_per_deposit);
      end if;

      select coalesce(sum(bonus_coins_credited), 0)
      into v_referred_bonus_total
      from public.referral_bonus_ledger
      where referred_user_id = v_purchase.user_id
        and status = 'credited';
      if v_config.max_bonus_per_referred_user is not null then
        v_referral_bonus := least(
          v_referral_bonus,
          greatest(0, v_config.max_bonus_per_referred_user - v_referred_bonus_total)
        );
      end if;

      select coalesce(sum(bonus_coins_credited), 0)
      into v_referrer_bonus_total
      from public.referral_bonus_ledger
      where referrer_id = v_referral.referrer_id
        and status = 'credited';
      if v_config.max_bonus_per_referrer is not null then
        v_referral_bonus := least(
          v_referral_bonus,
          greatest(0, v_config.max_bonus_per_referrer - v_referrer_bonus_total)
        );
      end if;

      v_bonus_balance := v_referrer_wallet.bonus_balance;
      v_bonus_award := v_referrer_wallet.bonus_award;
      v_bonus_wager_total := v_referrer_wallet.bonus_wager_total;
      v_bonus_wager_remaining := v_referrer_wallet.bonus_wager_remaining;
      v_bonus_expires_at := v_referrer_wallet.bonus_expires_at;

      if v_referral_bonus > 0 then
        if v_bonus_expires_at is null or v_bonus_expires_at <= now() then
          v_bonus_balance := 0;
          v_bonus_award := 0;
          v_bonus_wager_total := 0;
          v_bonus_wager_remaining := 0;
          v_bonus_expires_at := null;
        end if;

        v_bonus_capacity := greatest(0, least(
          999999999999.99 - v_bonus_balance,
          999999999999.99 - v_bonus_award,
          (999999999999.99 - v_bonus_wager_total) / 10,
          (999999999999.99 - v_bonus_wager_remaining) / 10
        ));
        v_referral_bonus := least(v_referral_bonus, floor(v_bonus_capacity / 10) * 10);

      end if;

      if v_referral_bonus > 0 then
        v_bonus_balance := v_bonus_balance + v_referral_bonus;
        v_bonus_award := v_bonus_award + v_referral_bonus;
        v_bonus_wager_total := v_bonus_wager_total + v_referral_bonus * 10;
        v_bonus_wager_remaining := v_bonus_wager_remaining + v_referral_bonus * 10;
        v_bonus_expires_at := greatest(
          coalesce(v_bonus_expires_at, now()),
          now() + interval '7 days'
        );

        if v_bonus_balance > 999999999999.99
           or v_bonus_award > 999999999999.99
           or v_bonus_wager_total > 999999999999.99
           or v_bonus_wager_remaining > 999999999999.99 then
          raise exception 'The referrer bonus limit was exceeded.' using errcode = '22003';
        end if;

        update public.coin_wallets
        set bonus_balance = v_bonus_balance,
            bonus_award = v_bonus_award,
            bonus_wager_total = v_bonus_wager_total,
            bonus_wager_remaining = v_bonus_wager_remaining,
            bonus_expires_at = v_bonus_expires_at,
            revision = revision + 1,
            updated_at = now()
        where user_id = v_referral.referrer_id;
      end if;

      update public.referral_bonus_ledger
      set bonus_percent = v_config.bonus_percent,
          bonus_coins_credited = v_referral_bonus,
          status = 'credited',
          credited_at = now(),
          void_reason = null
      where id = v_ledger.id;
    elsif v_ledger.status = 'pending_live_balance' then
      update public.referral_bonus_ledger
      set status = 'voided',
          void_reason = 'Referral was flagged or revoked before the deposit was credited.',
          voided_at = now()
      where id = v_ledger.id;
    end if;
  end if;

  return jsonb_build_object(
    'wallet', to_jsonb(v_wallet),
    'already_credited', false
  );
end;
$$;

revoke all on function public.credit_coin_purchase(text, bigint, text)
  from public, anon, authenticated;
grant execute on function public.credit_coin_purchase(text, bigint, text)
  to service_role;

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
  if p_status is null or p_status not in ('all', 'pending_live_balance', 'credited', 'voided') then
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
      ledger.id,
      referrals.id as referral_id,
      ledger.deposit_transaction_id,
      ledger.referrer_id,
      coalesce(nullif(referrer.email, ''), nullif(referrer.phone, ''), ledger.referrer_id::text) as referrer_label,
      ledger.referred_user_id,
      coalesce(nullif(referred.email, ''), nullif(referred.phone, ''), ledger.referred_user_id::text) as referred_user_label,
      ledger.qualifying_deposit_coins,
      ledger.bonus_percent,
      ledger.bonus_coins_credited,
      ledger.status,
      ledger.created_at,
      ledger.credited_at,
      ledger.void_reason,
      referrals.status as referral_status
    from public.referral_bonus_ledger as ledger
    join public.referrals as referrals on referrals.id = ledger.referral_id
    join auth.users as referrer on referrer.id = ledger.referrer_id
    join auth.users as referred on referred.id = ledger.referred_user_id
    where (p_status = 'all' or ledger.status = p_status)
      and (
        v_search is null
        or ledger.referrer_id::text ilike '%' || v_search || '%'
        or ledger.referred_user_id::text ilike '%' || v_search || '%'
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

create or replace function public.admin_update_referral_config(
  p_actor_user_id uuid,
  p_bonus_percent numeric,
  p_max_bonus_per_deposit numeric,
  p_max_bonus_per_referred_user numeric,
  p_max_bonus_per_referrer numeric,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_before public.referral_bonus_config%rowtype;
  v_after public.referral_bonus_config%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if p_actor_user_id is null
     or p_bonus_percent is null
     or p_bonus_percent < 0
     or p_bonus_percent > 50
     or p_bonus_percent <> round(p_bonus_percent, 2)
     or (p_max_bonus_per_deposit is not null and
         (p_max_bonus_per_deposit < 0 or p_max_bonus_per_deposit > 999999999999.99
          or p_max_bonus_per_deposit <> round(p_max_bonus_per_deposit, 2)
          or mod(p_max_bonus_per_deposit, 10) <> 0))
     or (p_max_bonus_per_referred_user is not null and
         (p_max_bonus_per_referred_user < 0 or p_max_bonus_per_referred_user > 999999999999.99
          or p_max_bonus_per_referred_user <> round(p_max_bonus_per_referred_user, 2)
          or mod(p_max_bonus_per_referred_user, 10) <> 0))
     or (p_max_bonus_per_referrer is not null and
         (p_max_bonus_per_referrer < 0 or p_max_bonus_per_referrer > 999999999999.99
          or p_max_bonus_per_referrer <> round(p_max_bonus_per_referrer, 2)
          or mod(p_max_bonus_per_referrer, 10) <> 0)) then
    raise exception 'Invalid referral bonus percentage or cap.' using errcode = '22023';
  end if;
  if length(v_reason) < 3 or length(v_reason) > 500 then
    raise exception 'A reason between 3 and 500 characters is required.' using errcode = '22023';
  end if;

  select * into v_before
  from public.referral_bonus_config
  where id = 1
  for update;
  if not found then
    raise exception 'Referral bonus configuration is missing.';
  end if;

  update public.referral_bonus_config
  set bonus_percent = p_bonus_percent,
      max_bonus_per_deposit = p_max_bonus_per_deposit,
      max_bonus_per_referred_user = p_max_bonus_per_referred_user,
      max_bonus_per_referrer = p_max_bonus_per_referrer,
      updated_by = p_actor_user_id,
      updated_at = now()
  where id = 1
  returning * into v_after;

  insert into public.referral_admin_audit_log (
    actor_user_id, action, reason, details
  ) values (
    p_actor_user_id,
    'configuration_updated',
    v_reason,
    jsonb_build_object('before', to_jsonb(v_before), 'after', to_jsonb(v_after))
  );

  return to_jsonb(v_after);
end;
$$;

create or replace function public.admin_moderate_referral(
  p_actor_user_id uuid,
  p_referral_id uuid,
  p_action text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_referral public.referrals%rowtype;
  v_previous_status text;
  v_next_status text;
  v_voided_entries integer := 0;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if p_actor_user_id is null or p_referral_id is null or p_action is null
     or p_action not in ('flag', 'unflag', 'revoke') then
    raise exception 'Invalid referral moderation request.' using errcode = '22023';
  end if;
  if length(v_reason) < 3 or length(v_reason) > 500 then
    raise exception 'A reason between 3 and 500 characters is required.' using errcode = '22023';
  end if;

  select * into v_referral
  from public.referrals
  where id = p_referral_id
  for update;
  if not found then
    raise exception 'Referral not found.' using errcode = 'P0002';
  end if;

  v_previous_status := v_referral.status;
  if (p_action = 'flag' and v_referral.status = 'flagged')
     or (p_action = 'revoke' and v_referral.status = 'revoked') then
    return jsonb_build_object(
      'referralId', p_referral_id,
      'status', v_referral.status,
      'pendingEntriesVoided', 0,
      'creditedBonusesReversed', false,
      'alreadyApplied', true
    );
  end if;

  if p_action = 'flag' then
    v_next_status := 'flagged';
  elsif p_action = 'unflag' then
    if v_referral.status <> 'flagged' then
      raise exception 'Only flagged referrals can be cleared.' using errcode = '22023';
    end if;
    v_next_status := 'active';
  else
    v_next_status := 'revoked';
  end if;

  if v_referral.status = 'revoked' and p_action <> 'revoke' then
    raise exception 'A revoked referral cannot be reactivated.' using errcode = '22023';
  end if;

  update public.referrals
  set status = v_next_status,
      status_reason = v_reason,
      updated_by = p_actor_user_id,
      updated_at = now()
  where id = p_referral_id;

  if p_action in ('flag', 'revoke') then
    update public.referral_bonus_ledger
    set status = 'voided',
        void_reason = case
          when p_action = 'flag' then 'Referral flagged by an administrator: ' || v_reason
          else 'Referral revoked by an administrator: ' || v_reason
        end,
        voided_at = now()
    where referral_id = p_referral_id
      and status = 'pending_live_balance';
    get diagnostics v_voided_entries = row_count;
  end if;

  insert into public.referral_admin_audit_log (
    actor_user_id, referral_id, action, reason, details
  ) values (
    p_actor_user_id,
    p_referral_id,
    case p_action
      when 'flag' then 'flagged'
      when 'unflag' then 'unflagged'
      else 'revoked'
    end,
    v_reason,
    jsonb_build_object(
      'previous_status', v_previous_status,
      'new_status', v_next_status,
      'pending_entries_voided', v_voided_entries,
      'credited_bonuses_reversed', false
    )
  );

  return jsonb_build_object(
    'referralId', p_referral_id,
    'status', v_next_status,
    'pendingEntriesVoided', v_voided_entries,
    'creditedBonusesReversed', false
  );
end;
$$;

revoke all on function public.admin_referral_dashboard(integer, integer, text, text)
  from public, anon, authenticated;
revoke all on function public.admin_update_referral_config(uuid, numeric, numeric, numeric, numeric, text)
  from public, anon, authenticated;
revoke all on function public.admin_moderate_referral(uuid, uuid, text, text)
  from public, anon, authenticated;

grant execute on function public.admin_referral_dashboard(integer, integer, text, text)
  to service_role;
grant execute on function public.admin_update_referral_config(uuid, numeric, numeric, numeric, numeric, text)
  to service_role;
grant execute on function public.admin_moderate_referral(uuid, uuid, text, text)
  to service_role;
