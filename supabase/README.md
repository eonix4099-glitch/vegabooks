# Supabase setup

Aetheria keeps demo play in the browser. Account wallets, Paystack coin credits, bonus wagering, and real-play spins are handled by Supabase. The browser only contains the Supabase publishable key; Paystack and Supabase server secrets stay in Edge Function secrets.

The free-spin wallet, triggering bet, and multiplier are persisted server-side, so reloading the page cannot change an awarded free-spin round.

## 1. Prepare the project

Install the Supabase CLI using the official Windows instructions, then open PowerShell in this project folder and run:

```powershell
supabase login
supabase link --project-ref uuokisgfxzcilaijuosk
```

## 2. Apply the database migrations

Review the migration, then push it to the linked project:

```powershell
supabase db push
```

These migrations create account-owned wallets, multi-currency purchase and spin records, row-level security policies, server-only credit/settlement functions, and the limited service-role permissions used by the Edge Functions.

## 3. Add server secrets

In the Supabase Dashboard, open **Edge Functions → Secrets**, or set the values from PowerShell:

```powershell
supabase secrets set PAYSTACK_SECRET_KEY="<Paystack secret key>" PAYSTACK_WEBHOOK_SECRET="<Paystack whsec_ signing secret>" PUBLIC_APP_URL="https://vegabooks.cseric069.workers.dev/games/aetheria-celestial-fortune-slots"
```

Use the Paystack **test** secret and its matching webhook signing secret first. Coin purchase checkout defaults to KES. Set `PAYSTACK_ENABLED_CURRENCIES` only to currencies actually activated for this merchant, for example:

```powershell
supabase secrets set PAYSTACK_ENABLED_CURRENCIES="KES,NGN,GHS,ZAR,XOF,USD"
```

Do not copy this example without confirming each currency in the merchant dashboard. The pricing table includes local market prices for all configured African countries, but Paystack checkout is currently offered only for KES, NGN, GHS, ZAR, XOF, and USD; other currency bundles are shown as unavailable. Minimum transaction amounts can also make a market's smallest bundle unavailable. Never put payment secrets in the game page, `supabase-client-config.js`, Git, or chat. Supabase injects its server URL and API keys into Edge Functions; do not copy service-role/secret keys into the browser.

## 4. Deploy the Edge Functions

From the project folder:

```powershell
supabase functions deploy create-coin-purchase
supabase functions deploy verify-coin-purchase
supabase functions deploy paid-spin
supabase functions deploy paystack-webhook
```

The webhook is the only function configured without JWT verification; it validates Paystack's timestamped `Paystack-Signature` against the raw request body instead. All browser-invoked functions require an authenticated Supabase user.

## 5. Configure Auth and Paystack

In **Supabase → Authentication → URL Configuration**:

- Set the Site URL to `https://vegabooks.cseric069.workers.dev`.
- Add `https://vegabooks.cseric069.workers.dev/games/aetheria-celestial-fortune-slots` to the redirect URL allowlist. Keep the existing legacy redirect URLs until older links and sessions have expired.
- Enable the Email provider and disable email confirmation for password-based sign-up/sign-in.
- Password recovery always redirects to the published Cloudflare Worker game page, including when requested from a local copy. Configure email delivery and keep that page in the redirect URL allowlist above.
- Phone sign-up/sign-in also uses passwords, with phone confirmation disabled to avoid SMS codes. Supabase still requires valid SMS-provider credentials (Twilio Account SID, Auth Token, and Message Service SID) before the Phone provider can be enabled; enter them privately in the Dashboard.
- The phone picker includes the worldwide country list; phone numbers are validated and normalized to international format.

In the Paystack Dashboard, enable the currencies and payment methods the merchant account is approved to accept, then configure the webhook URL:

```text
https://uuokisgfxzcilaijuosk.supabase.co/functions/v1/paystack-webhook
```

Set the `PUBLIC_APP_URL` secret to the exact published game page if the GitHub Pages URL changes. The in-page Paystack checkout presents methods enabled for the selected currency; local methods depend on the merchant's Paystack configuration and country eligibility.

## 6. Verify before launch

Run the local pricing, engine, and webhook-signature tests:

```powershell
node --test supabase/functions/_shared/coin-pricing.test.mjs supabase/functions/_shared/slot-engine.test.mjs supabase/functions/_shared/paystack-signature.test.mjs
```

Then test email/password sign-up/sign-in and forgot-password recovery, phone/password sign-up/sign-in, country selection, account wallet loading, an in-page test-mode Paystack purchase, manual status verification, webhook delivery, bonus wagering, and real spins. Do not announce live payments until the migration and all functions are deployed and these flows pass.

The server allows up to 100 cascade tumbles in a single paid spin as a resource-safety bound. There are no cash-outs.

## 7. Deploy the game to Cloudflare Workers

The root `wrangler.jsonc` configures the `vegabooks` static-assets Worker. Its build script stages the public HTML/config files and the shared `coin-pricing.mjs` browser asset into `dist`; Supabase functions, migrations, and secrets are not included.

The clean public URLs are `https://vegabooks.cseric069.workers.dev/` for the game room and `https://vegabooks.cseric069.workers.dev/games/aetheria-celestial-fortune-slots` for Aetheria. Legacy `.html` URLs redirect to these canonical paths.

From the project root, install the locked Wrangler version, authorize the Cloudflare account configured in `wrangler.jsonc`, then deploy:

```powershell
npm ci
npx wrangler login
npm run deploy
```

Use `npm run deploy:dry-run` to validate the asset bundle without deploying, or `npm run preview` for local Worker preview.

## 8. Admin console

The admin page is available at `https://vegabooks.cseric069.workers.dev/admin/account-management` (backed by `admin.html`). It uses the authenticated session and calls the `admin-console` Edge Function; the service-role key stays server-side. The payments view reads Supabase purchase records only and does not call Paystack.

After applying the migration with `supabase db push`, set a comma-separated allowlist of admin **user UUIDs** and deploy the function:

```powershell
supabase secrets set ADMIN_USER_IDS="<admin-user-uuid>,<another-admin-user-uuid>"
supabase functions deploy admin-console
```

Only allowlisted UUIDs can manage account access or view payment and referral records. Account suspensions and bans require a reason and are audit logged. The migration also creates referral codes and records signup attribution; it does not grant referral rewards.
