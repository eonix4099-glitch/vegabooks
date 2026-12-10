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

These migrations create account-owned wallets, purchase and spin records, row-level security policies, server-only credit/settlement functions, and the limited purchase-table permissions required by the `create-coin-purchase` Edge Function.

## 3. Add server secrets

In the Supabase Dashboard, open **Edge Functions → Secrets**, or set the values from PowerShell:

```powershell
supabase secrets set PAYSTACK_SECRET_KEY="<Paystack secret key>" PAYSTACK_WEBHOOK_SECRET="<Paystack whsec_ signing secret>" PUBLIC_APP_URL="https://eonix4099-glitch.github.io/vegabooks/aetheria_celestial_fortune_slots.html"
```

Use the Paystack **test** secret and its matching webhook signing secret first. Never put either secret in the game page, `supabase-client-config.js`, Git, or chat. Supabase injects its server URL and API keys into Edge Functions; do not copy service-role/secret keys into the browser.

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

- Set the Site URL to `https://eonix4099-glitch.github.io/vegabooks`.
- Add `https://eonix4099-glitch.github.io/vegabooks/aetheria_celestial_fortune_slots.html` to the redirect URL allowlist.
- For local testing, also allow `http://localhost:8000/aetheria_celestial_fortune_slots.html`.
- Enable the Email provider and disable email confirmation for password-based sign-up/sign-in.
- Password recovery sends a reset link by email; configure email delivery and keep the game page in the redirect URL allowlist above.
- Phone sign-up/sign-in also uses passwords, with phone confirmation disabled to avoid SMS codes. Supabase still requires valid SMS-provider credentials (Twilio Account SID, Auth Token, and Message Service SID) before the Phone provider can be enabled; enter them privately in the Dashboard.
- The phone picker includes the worldwide country list; phone numbers are validated and normalized to international format.

In the Paystack Dashboard, configure the webhook URL:

```text
https://uuokisgfxzcilaijuosk.supabase.co/functions/v1/paystack-webhook
```

Set the `PUBLIC_APP_URL` secret to the exact published game page if the GitHub Pages URL changes. Confirm that the Paystack account supports KES before enabling live payments.

## 6. Verify before launch

Run the local engine and webhook-signature tests:

```powershell
node --test supabase/functions/_shared/slot-engine.test.mjs supabase/functions/_shared/paystack-signature.test.mjs
```

Then test email/password sign-up/sign-in and forgot-password recovery, phone/password sign-up/sign-in, account wallet loading, a test-mode Paystack purchase, callback verification, webhook delivery, bonus wagering, and real spins. Do not announce live payments until the migration and all functions are deployed and these flows pass.

The server allows up to 100 cascade tumbles in a single paid spin as a resource-safety bound. There are no cash-outs.
