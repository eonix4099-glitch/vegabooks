alter table public.coin_purchases
  add column amount_minor bigint,
  add column amount_local numeric(14, 3),
  add column country_code text;

update public.coin_purchases
set amount_minor = amount_kes_minor,
    amount_local = amount_kes_minor::numeric / 100,
    country_code = 'KE';

alter table public.coin_purchases
  alter column amount_minor set not null,
  alter column amount_local set not null,
  alter column country_code set default 'KE',
  alter column country_code set not null,
  alter column amount_kes_minor drop not null;

alter table public.coin_purchases
  drop constraint if exists coin_purchases_amount_kes_minor_check,
  drop constraint if exists coin_purchases_currency_check,
  add constraint coin_purchases_amount_minor_positive check (amount_minor > 0),
  add constraint coin_purchases_amount_local_positive check (amount_local > 0),
  add constraint coin_purchases_country_code_format check (country_code ~ '^[A-Z]{2}$');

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

revoke all on function public.credit_coin_purchase(text, bigint, text) from public, anon, authenticated;
grant execute on function public.credit_coin_purchase(text, bigint, text) to service_role;

grant select (
  id,
  user_id,
  reference,
  amount_minor,
  amount_local,
  country_code,
  coins,
  currency,
  status,
  bonus_awarded,
  created_at,
  paid_at
)
  on table public.coin_purchases to service_role;
