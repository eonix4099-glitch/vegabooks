create table if not exists public.coin_withdrawal_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  amount numeric(14, 2) not null check (amount > 0),
  method text not null check (method in ('mobile_money', 'paypal', 'crypto')),
  country_code text,
  provider text,
  phone text,
  paypal_email text,
  crypto_coin text,
  crypto_network text,
  crypto_address text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'paid')),
  admin_note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

create index if not exists coin_withdrawal_requests_user_created_idx
  on public.coin_withdrawal_requests (user_id, created_at desc);

create index if not exists coin_withdrawal_requests_status_created_idx
  on public.coin_withdrawal_requests (status, created_at desc);

alter table public.coin_withdrawal_requests enable row level security;

drop policy if exists "Players can read their own withdrawal requests"
  on public.coin_withdrawal_requests;
create policy "Players can read their own withdrawal requests"
  on public.coin_withdrawal_requests for select
  to authenticated
  using (auth.uid() = user_id);

revoke all on public.coin_withdrawal_requests from anon, authenticated;
grant select on public.coin_withdrawal_requests to authenticated;

drop function if exists public.request_coin_withdrawal(uuid, numeric, text);

create or replace function public.request_coin_withdrawal(
  p_user_id uuid,
  p_amount numeric,
  p_method text,
  p_country_code text default null,
  p_provider text default null,
  p_phone text default null,
  p_paypal_email text default null,
  p_crypto_coin text default null,
  p_crypto_network text default null,
  p_crypto_address text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_wallet public.coin_wallets%rowtype;
  v_request public.coin_withdrawal_requests%rowtype;
begin
  if p_user_id is null or p_amount is null or p_amount <= 0 or p_amount <> trunc(p_amount, 2) then
    raise exception 'Invalid withdrawal request.' using errcode = '22023';
  end if;
  if p_method not in ('mobile_money', 'paypal', 'crypto') then
    raise exception 'Invalid withdrawal method.' using errcode = '22023';
  end if;
  if p_method = 'mobile_money' and (
    p_country_code is null or p_provider is null or p_phone is null or p_phone !~ '^\+[1-9][0-9]{7,14}$'
  ) then
    raise exception 'Invalid mobile money details.' using errcode = '22023';
  end if;
  if p_method = 'paypal' and (
    p_paypal_email is null or p_paypal_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  ) then
    raise exception 'Invalid PayPal email.' using errcode = '22023';
  end if;
  if p_method = 'crypto' and (
    p_crypto_coin is null or p_crypto_network is null or p_crypto_address is null or length(trim(p_crypto_address)) < 20
  ) then
    raise exception 'Invalid crypto wallet details.' using errcode = '22023';
  end if;

  select * into v_wallet
  from public.coin_wallets
  where user_id = p_user_id
  for update;

  if not found then
    raise exception 'Account wallet was not found.' using errcode = 'P0002';
  end if;
  if v_wallet.balance < p_amount then
    raise exception 'Insufficient coin balance.' using errcode = '40001';
  end if;

  update public.coin_wallets
  set balance = balance - p_amount,
      revision = revision + 1,
      updated_at = now()
  where user_id = p_user_id
  returning * into v_wallet;

  insert into public.coin_withdrawal_requests (
    user_id, amount, method, country_code, provider, phone,
    paypal_email, crypto_coin, crypto_network, crypto_address
  )
  values (
    p_user_id, p_amount, p_method, p_country_code, p_provider, p_phone,
    p_paypal_email, p_crypto_coin, p_crypto_network, p_crypto_address
  )
  returning * into v_request;

  return jsonb_build_object(
    'requestId', v_request.id,
    'wallet', to_jsonb(v_wallet)
  );
end;
$$;

revoke all on function public.request_coin_withdrawal(uuid, numeric, text, text, text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.request_coin_withdrawal(uuid, numeric, text, text, text, text, text, text, text, text)
  to service_role;
