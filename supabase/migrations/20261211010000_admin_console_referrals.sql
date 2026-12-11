create table if not exists public.account_admin_status (
  user_id uuid primary key references auth.users (id) on delete cascade,
  status text not null check (status in ('suspended', 'banned')),
  reason text not null,
  expires_at timestamptz,
  updated_by uuid not null references auth.users (id),
  updated_at timestamptz not null default now(),
  check ((status = 'suspended' and expires_at is not null) or (status = 'banned' and expires_at is null))
);

create table if not exists public.admin_action_log (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid not null references auth.users (id),
  target_user_id uuid not null references auth.users (id),
  action text not null check (action in ('suspend', 'ban', 'restore')),
  reason text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists admin_action_log_created_idx
  on public.admin_action_log (created_at desc);

create table if not exists public.referral_codes (
  user_id uuid primary key references auth.users (id) on delete cascade,
  code text not null unique check (code ~ '^[A-F0-9]{16}$'),
  created_at timestamptz not null default now()
);

create table if not exists public.referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_id uuid not null references auth.users (id) on delete cascade,
  referred_user_id uuid not null unique references auth.users (id) on delete cascade,
  referral_code text not null references public.referral_codes (code),
  created_at timestamptz not null default now(),
  check (referrer_id <> referred_user_id)
);

create index if not exists referrals_referrer_created_idx
  on public.referrals (referrer_id, created_at desc);
create index if not exists referrals_created_idx
  on public.referrals (created_at desc);

alter table public.account_admin_status enable row level security;
alter table public.admin_action_log enable row level security;
alter table public.referral_codes enable row level security;
alter table public.referrals enable row level security;

revoke all on public.account_admin_status, public.admin_action_log, public.referrals
  from public, anon, authenticated;
revoke all on public.referral_codes from public, anon, authenticated;
grant all on public.account_admin_status, public.admin_action_log, public.referral_codes, public.referrals
  to service_role;
grant select on public.referral_codes to authenticated;

create or replace function public.current_user_account_is_active()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select not exists (
    select 1
    from public.account_admin_status
    where user_id = auth.uid()
      and (expires_at is null or expires_at > now())
  );
$$;

revoke all on function public.current_user_account_is_active() from public, anon;
grant execute on function public.current_user_account_is_active() to authenticated, service_role;

drop policy if exists "Players can read their own wallet" on public.coin_wallets;
create policy "Active players can read their own wallet"
  on public.coin_wallets for select
  to authenticated
  using (auth.uid() = user_id and public.current_user_account_is_active());

drop policy if exists "Players can read their own purchases" on public.coin_purchases;
create policy "Active players can read their own purchases"
  on public.coin_purchases for select
  to authenticated
  using (auth.uid() = user_id and public.current_user_account_is_active());

drop policy if exists "Players can read their own spins" on public.paid_spins;
create policy "Active players can read their own spins"
  on public.paid_spins for select
  to authenticated
  using (auth.uid() = user_id and public.current_user_account_is_active());

create policy "Users can read their own referral code"
  on public.referral_codes for select
  to authenticated
  using (auth.uid() = user_id and public.current_user_account_is_active());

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

  v_referral_code := upper(trim(coalesce(new.raw_user_meta_data->>'referral_code', '')));
  if v_referral_code ~ '^[A-F0-9]{16}$' then
    select user_id into v_referrer_id
    from public.referral_codes
    where code = v_referral_code;

    if found and v_referrer_id <> new.id then
      insert into public.referrals (referrer_id, referred_user_id, referral_code)
      values (v_referrer_id, new.id, v_referral_code)
      on conflict (referred_user_id) do nothing;
    end if;
  end if;

  return new;
end;
$$;

do $$
declare
  v_user record;
  v_code text;
begin
  for v_user in select id from auth.users loop
    loop
      v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16));
      insert into public.referral_codes (user_id, code)
      values (v_user.id, v_code)
      on conflict do nothing;
      exit when found or exists (
        select 1 from public.referral_codes where user_id = v_user.id
      );
    end loop;
  end loop;
end;
$$;

drop trigger if exists create_referral_after_signup on auth.users;
create trigger create_referral_after_signup
  after insert on auth.users
  for each row execute function public.handle_new_user_referral();
