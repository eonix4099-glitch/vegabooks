alter table public.admin_action_log
  drop constraint if exists admin_action_log_action_check;

alter table public.admin_action_log
  add constraint admin_action_log_action_check
  check (action in ('suspend', 'ban', 'restore', 'wallet_adjustment'));

create or replace function public.admin_adjust_coin_wallet(
  p_actor_user_id uuid,
  p_target_user_id uuid,
  p_coins numeric,
  p_bonus numeric,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_wallet public.coin_wallets%rowtype;
  v_balance_before numeric;
  v_bonus_balance_before numeric;
  v_bonus_balance numeric;
  v_bonus_award numeric;
  v_bonus_wager_total numeric;
  v_bonus_wager_remaining numeric;
  v_bonus_expires_at timestamptz;
  v_max_amount constant numeric := 999999999999.99;
begin
  if p_actor_user_id is null or p_target_user_id is null
     or p_coins is null or p_bonus is null
     or p_coins < 0 or p_bonus < 0
     or p_coins > v_max_amount or p_bonus > v_max_amount
     or p_coins <> trunc(p_coins, 2)
     or p_bonus <> trunc(p_bonus, 2)
     or (p_coins = 0 and p_bonus = 0) then
    raise exception 'Invalid wallet adjustment.' using errcode = '22023';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 3 or length(btrim(p_reason)) > 500 then
    raise exception 'A reason between 3 and 500 characters is required.' using errcode = '22023';
  end if;

  insert into public.coin_wallets (user_id)
  values (p_target_user_id)
  on conflict (user_id) do nothing;

  select * into v_wallet
  from public.coin_wallets
  where user_id = p_target_user_id
  for update;

  v_balance_before := v_wallet.balance;
  v_bonus_balance_before := v_wallet.bonus_balance;
  v_bonus_balance := v_wallet.bonus_balance;
  v_bonus_award := v_wallet.bonus_award;
  v_bonus_wager_total := v_wallet.bonus_wager_total;
  v_bonus_wager_remaining := v_wallet.bonus_wager_remaining;
  v_bonus_expires_at := v_wallet.bonus_expires_at;

  if p_bonus > 0 then
    if v_bonus_expires_at is null or v_bonus_expires_at <= now() then
      v_bonus_balance := 0;
      v_bonus_award := 0;
      v_bonus_wager_total := 0;
      v_bonus_wager_remaining := 0;
      v_bonus_expires_at := null;
    end if;

    v_bonus_balance := v_bonus_balance + p_bonus;
    v_bonus_award := v_bonus_award + p_bonus;
    v_bonus_wager_total := v_bonus_wager_total + p_bonus * 10;
    v_bonus_wager_remaining := v_bonus_wager_remaining + p_bonus * 10;
    v_bonus_expires_at := greatest(coalesce(v_bonus_expires_at, now()), now() + interval '7 days');
  end if;

  if v_wallet.balance + p_coins > v_max_amount
     or v_bonus_balance > v_max_amount
     or v_bonus_award > v_max_amount
     or v_bonus_wager_total > v_max_amount
     or v_bonus_wager_remaining > v_max_amount then
    raise exception 'The wallet adjustment exceeds the supported balance limit.' using errcode = '22003';
  end if;

  update public.coin_wallets
  set balance = balance + p_coins,
      bonus_balance = v_bonus_balance,
      bonus_award = v_bonus_award,
      bonus_wager_total = v_bonus_wager_total,
      bonus_wager_remaining = v_bonus_wager_remaining,
      bonus_expires_at = v_bonus_expires_at,
      revision = revision + 1,
      updated_at = now()
  where user_id = p_target_user_id
  returning * into v_wallet;

  insert into public.admin_action_log (
    actor_user_id,
    target_user_id,
    action,
    reason,
    details
  ) values (
    p_actor_user_id,
    p_target_user_id,
    'wallet_adjustment',
    btrim(p_reason),
    jsonb_build_object(
      'coins_added', p_coins,
      'bonus_added', p_bonus,
      'balance_before', v_balance_before,
      'balance_after', v_wallet.balance,
      'bonus_balance_before', v_bonus_balance_before,
      'bonus_balance_after', v_wallet.bonus_balance,
      'bonus_expires_at', v_wallet.bonus_expires_at
    )
  );

  return jsonb_build_object('wallet', to_jsonb(v_wallet));
end;
$$;

revoke all on function public.admin_adjust_coin_wallet(uuid, uuid, numeric, numeric, text)
  from public, anon, authenticated;
grant execute on function public.admin_adjust_coin_wallet(uuid, uuid, numeric, numeric, text)
  to service_role;
