grant select (user_id, reference, amount_kes_minor, currency, status)
  on table public.coin_purchases to service_role;
grant select on table public.coin_wallets to service_role;
grant select (user_id, request_id, bet, outcome, wallet_after)
  on table public.paid_spins to service_role;
