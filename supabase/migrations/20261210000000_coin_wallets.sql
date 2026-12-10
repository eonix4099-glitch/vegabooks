create table if not exists public.coin_wallets (
  user_id uuid primary key references auth.users (id) on delete cascade,
  balance numeric(14, 2) not null default 0 check (balance >= 0),
  bonus_balance numeric(14, 2) not null default 0 check (bonus_balance >= 0),
  bonus_award numeric(14, 2) not null default 0 check (bonus_award >= 0),
  bonus_wager_total numeric(14, 2) not null default 0 check (bonus_wager_total >= 0),
  bonus_wager_remaining numeric(14, 2) not null default 0 check (bonus_wager_remaining >= 0),
  bonus_expires_at timestamptz,
  welcome_bonus_claimed boolean not null default false,
  free_spins_left integer not null default 0 check (free_spins_left >= 0),
  free_spin_wallet text not null default 'coins' check (free_spin_wallet in ('coins', 'bonus')),
  free_spin_bet numeric(14, 2) not null default 2
    check (free_spin_bet in (0.4, 1, 2, 5, 10, 20, 50, 100)),
  free_spin_multiplier integer not null default 1 check (free_spin_multiplier >= 1),
  revision bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.coin_purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  reference text not null unique,
  amount_kes_minor bigint not null check (amount_kes_minor >= 5000),
  coins numeric(14, 2) not null check (coins > 0),
  currency text not null default 'KES' check (currency = 'KES'),
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed')),
  bonus_awarded numeric(14, 2) not null default 0 check (bonus_awarded >= 0),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

create table if not exists public.paid_spins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  request_id uuid not null,
  bet numeric(14, 2) not null check (bet > 0),
  wallet_type text not null check (wallet_type in ('coins', 'bonus')),
  total_win numeric(14, 2) not null check (total_win >= 0),
  outcome jsonb not null,
  wallet_after jsonb not null,
  created_at timestamptz not null default now(),
  unique (user_id, request_id)
);

create index if not exists coin_purchases_user_created_idx
  on public.coin_purchases (user_id, created_at desc);

create index if not exists paid_spins_user_created_idx
  on public.paid_spins (user_id, created_at desc);

alter table public.coin_wallets enable row level security;
alter table public.coin_purchases enable row level security;
alter table public.paid_spins enable row level security;

drop policy if exists "Players can read their own wallet" on public.coin_wallets;
create policy "Players can read their own wallet"
  on public.coin_wallets for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Players can read their own purchases" on public.coin_purchases;
create policy "Players can read their own purchases"
  on public.coin_purchases for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Players can read their own spins" on public.paid_spins;
create policy "Players can read their own spins"
  on public.paid_spins for select
  to authenticated
  using (auth.uid() = user_id);

revoke all on public.coin_wallets from anon, authenticated;
revoke all on public.coin_purchases from anon, authenticated;
revoke all on public.paid_spins from anon, authenticated;
grant select on public.coin_wallets, public.coin_purchases, public.paid_spins to authenticated;

create or replace function public.create_coin_wallet_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.coin_wallets (user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists create_coin_wallet_after_signup on auth.users;
create trigger create_coin_wallet_after_signup
  after insert on auth.users
  for each row execute function public.create_coin_wallet_for_new_user();

insert into public.coin_wallets (user_id)
select id from auth.users
on conflict (user_id) do nothing;

create or replace function public.credit_coin_purchase(
  p_reference text,
  p_amount_kes_minor bigint,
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
  v_coins numeric(14, 2);
  v_bonus numeric(14, 2) := 0;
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

  if v_purchase.status <> 'pending'
     or v_purchase.amount_kes_minor <> p_amount_kes_minor
     or v_purchase.currency <> p_currency
     or p_currency <> 'KES' then
    raise exception 'Purchase details do not match';
  end if;

  insert into public.coin_wallets (user_id)
  values (v_purchase.user_id)
  on conflict (user_id) do nothing;

  select * into v_wallet
  from public.coin_wallets
  where user_id = v_purchase.user_id
  for update;

  v_coins := (v_purchase.amount_kes_minor::numeric / 100)::numeric(14, 2);
  if not v_wallet.welcome_bonus_claimed then
    v_bonus := least(v_coins, 5000)::numeric(14, 2);
  end if;

  update public.coin_wallets
  set balance = balance + v_coins,
      bonus_balance = bonus_balance + v_bonus,
      bonus_award = case when v_bonus > 0 then v_bonus else bonus_award end,
      bonus_wager_total = case when v_bonus > 0 then v_bonus * 10 else bonus_wager_total end,
      bonus_wager_remaining = case when v_bonus > 0 then v_bonus * 10 else bonus_wager_remaining end,
      bonus_expires_at = case when v_bonus > 0 then now() + interval '7 days' else bonus_expires_at end,
      welcome_bonus_claimed = welcome_bonus_claimed or v_bonus > 0,
      revision = revision + 1,
      updated_at = now()
  where user_id = v_purchase.user_id
  returning * into v_wallet;

  update public.coin_purchases
  set status = 'paid',
      bonus_awarded = v_bonus,
      paid_at = now()
  where id = v_purchase.id;

  return jsonb_build_object(
    'wallet', to_jsonb(v_wallet),
    'already_credited', false
  );
end;
$$;

create or replace function public.settle_paid_spin(
  p_user_id uuid,
  p_request_id uuid,
  p_expected_revision bigint,
  p_bet numeric,
  p_requested_wallet text,
  p_outcome jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_existing public.paid_spins%rowtype;
  v_wallet public.coin_wallets%rowtype;
  v_is_free_spin boolean;
  v_balance numeric(14, 2);
  v_bonus_balance numeric(14, 2);
  v_bonus_award numeric(14, 2);
  v_wager_total numeric(14, 2);
  v_wager_remaining numeric(14, 2);
  v_bonus_expires_at timestamptz;
  v_welcome_bonus_claimed boolean;
  v_free_spins integer;
  v_free_spin_wallet text;
  v_free_spin_bet numeric(14, 2);
  v_multiplier integer;
  v_total_win numeric(14, 2);
  v_awarded_spins integer;
  v_spin_wallet text;
  v_wallet_json jsonb;
begin
  if p_user_id is null or p_request_id is null then
    raise exception 'User and request identifiers are required';
  end if;

  select * into v_existing
  from public.paid_spins
  where user_id = p_user_id and request_id = p_request_id;
  if found then
    return jsonb_build_object(
      'outcome', v_existing.outcome,
      'wallet', v_existing.wallet_after,
      'already_settled', true
    );
  end if;

  select * into v_wallet
  from public.coin_wallets
  where user_id = p_user_id
  for update;
  if not found then
    raise exception 'Wallet not found';
  end if;

  if p_expected_revision is null or v_wallet.revision <> p_expected_revision then
    raise exception using
      errcode = '40001',
      message = 'Wallet changed; refresh and retry';
  end if;

  if p_bet is null
     or p_requested_wallet is null
     or p_bet not in (0.4, 1, 2, 5, 10, 20, 50, 100)
     or p_requested_wallet not in ('coins', 'bonus') then
    raise exception 'Invalid bet or wallet';
  end if;

  if jsonb_typeof(p_outcome) is distinct from 'object'
     or jsonb_typeof(p_outcome->'steps') is distinct from 'array'
     or jsonb_typeof(p_outcome->'totalWin') is distinct from 'number'
     or jsonb_typeof(p_outcome->'awardedSpins') is distinct from 'number'
     or jsonb_typeof(p_outcome->'nextMultiplier') is distinct from 'number'
     or jsonb_typeof(p_outcome->'isFreeSpin') is distinct from 'boolean' then
    raise exception 'Invalid spin outcome';
  end if;

  if jsonb_array_length(p_outcome->'steps') = 0 then
    raise exception 'Spin outcome must include at least one step';
  end if;

  v_total_win := (p_outcome->>'totalWin')::numeric;
  v_awarded_spins := (p_outcome->>'awardedSpins')::integer;
  if v_total_win < 0
     or v_awarded_spins not in (0, 10, 15, 20)
     or (p_outcome->>'nextMultiplier')::integer < 1
     or (p_outcome->>'nextMultiplier')::integer > 2147483647 then
    raise exception 'Invalid spin result';
  end if;

  v_balance := v_wallet.balance;
  v_bonus_balance := v_wallet.bonus_balance;
  v_bonus_award := v_wallet.bonus_award;
  v_wager_total := v_wallet.bonus_wager_total;
  v_wager_remaining := v_wallet.bonus_wager_remaining;
  v_bonus_expires_at := v_wallet.bonus_expires_at;
  v_welcome_bonus_claimed := v_wallet.welcome_bonus_claimed;
  v_free_spins := v_wallet.free_spins_left;
  v_free_spin_wallet := v_wallet.free_spin_wallet;
  v_free_spin_bet := v_wallet.free_spin_bet;
  v_multiplier := v_wallet.free_spin_multiplier;

  if v_bonus_expires_at is not null and v_bonus_expires_at <= now() then
    v_bonus_balance := 0;
    v_bonus_award := 0;
    v_wager_total := 0;
    v_wager_remaining := 0;
    v_bonus_expires_at := null;
    if v_free_spin_wallet = 'bonus' then v_free_spin_wallet := 'coins'; end if;
  end if;

  v_is_free_spin := v_free_spins > 0;
  if coalesce((p_outcome->>'isFreeSpin')::boolean, false) <> v_is_free_spin then
    raise exception using
      errcode = '40001',
      message = 'Free-spin state changed; refresh and retry';
  end if;

  if v_is_free_spin then
    if p_bet <> v_free_spin_bet then
      raise exception using
        errcode = '40001',
        message = 'Free-spin bet changed; refresh and retry';
    end if;
    v_spin_wallet := v_free_spin_wallet;
    v_free_spins := v_free_spins - 1;
  else
    v_spin_wallet := p_requested_wallet;
    if v_spin_wallet = 'bonus' and v_bonus_expires_at is null then
      v_spin_wallet := 'coins';
    end if;
    if v_spin_wallet = 'bonus' then
      if v_bonus_balance < p_bet then
        raise exception 'Insufficient bonus coins';
      end if;
      if v_wager_remaining > 0 and p_bet > v_bonus_award * 0.05 then
        raise exception 'Bonus bet limit exceeded';
      end if;
      v_bonus_balance := v_bonus_balance - p_bet;
      if v_wager_remaining > 0 then
        v_wager_remaining := greatest(0, v_wager_remaining - p_bet);
      end if;
    else
      if v_balance < p_bet then
        raise exception 'Insufficient coins';
      end if;
      v_balance := v_balance - p_bet;
    end if;
  end if;

  if v_spin_wallet = 'bonus' then
    v_bonus_balance := v_bonus_balance + v_total_win;
  else
    v_balance := v_balance + v_total_win;
  end if;

  if v_awarded_spins > 0 then
    if not v_is_free_spin then
      v_free_spin_wallet := v_spin_wallet;
      v_free_spin_bet := p_bet;
    end if;
    v_free_spins := v_free_spins + v_awarded_spins;
  end if;

  v_multiplier := case
    when v_free_spins > 0 then (p_outcome->>'nextMultiplier')::integer
    else 1
  end;

  if v_bonus_expires_at is null then
    v_bonus_balance := 0;
    v_bonus_award := 0;
    v_wager_total := 0;
    v_wager_remaining := 0;
  elsif v_free_spins = 0 and v_wager_remaining <= 0 then
    v_balance := v_balance + v_bonus_balance;
    v_bonus_balance := 0;
    v_bonus_award := 0;
    v_wager_total := 0;
    v_wager_remaining := 0;
    v_bonus_expires_at := null;
  elsif v_free_spins = 0 and v_bonus_balance <= 0 and v_wager_remaining > 0 then
    v_bonus_award := 0;
    v_wager_total := 0;
    v_wager_remaining := 0;
    v_bonus_expires_at := null;
  end if;

  update public.coin_wallets
  set balance = v_balance,
      bonus_balance = v_bonus_balance,
      bonus_award = v_bonus_award,
      bonus_wager_total = v_wager_total,
      bonus_wager_remaining = v_wager_remaining,
      bonus_expires_at = v_bonus_expires_at,
      welcome_bonus_claimed = v_welcome_bonus_claimed,
      free_spins_left = v_free_spins,
      free_spin_wallet = case when v_free_spins > 0 then v_free_spin_wallet else 'coins' end,
      free_spin_bet = case when v_free_spins > 0 then v_free_spin_bet else 2 end,
      free_spin_multiplier = v_multiplier,
      revision = revision + 1,
      updated_at = now()
  where user_id = p_user_id
  returning * into v_wallet;

  v_wallet_json := to_jsonb(v_wallet);
  insert into public.paid_spins (
    user_id, request_id, bet, wallet_type, total_win, outcome, wallet_after
  ) values (
    p_user_id, p_request_id, p_bet, v_spin_wallet, v_total_win, p_outcome, v_wallet_json
  );

  return jsonb_build_object(
    'outcome', p_outcome,
    'wallet', v_wallet_json,
    'already_settled', false
  );
end;
$$;

revoke all on function public.credit_coin_purchase(text, bigint, text) from public, anon, authenticated;
revoke all on function public.settle_paid_spin(uuid, uuid, bigint, numeric, text, jsonb) from public, anon, authenticated;
grant execute on function public.credit_coin_purchase(text, bigint, text) to service_role;
grant execute on function public.settle_paid_spin(uuid, uuid, bigint, numeric, text, jsonb) to service_role;
