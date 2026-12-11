import { isAccountActive } from "../_shared/account-status.ts";
import { handleOptions, jsonResponse } from "../_shared/http.ts";
import { createServiceClient, getAuthenticatedUser } from "../_shared/supabase.ts";

Deno.serve(async (request: Request) => {
  const preflight = handleOptions(request);
  if (preflight) return preflight;
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  try {
    const user = await getAuthenticatedUser(request);
    if (!user) return jsonResponse({ error: "Sign in before requesting a withdrawal." }, 401);

    const body = await request.json();
    const amount = Number(body?.amount);
    const method = body?.method;
    const countryCode = typeof body?.countryCode === "string" ? body.countryCode.trim().toUpperCase() : null;
    const provider = typeof body?.provider === "string" ? body.provider.trim() : null;
    const phone = typeof body?.phone === "string" ? body.phone.trim().replace(/[\s()-]/g, "") : null;
    const paypalEmail = typeof body?.paypalEmail === "string" ? body.paypalEmail.trim().toLowerCase() : null;
    const cryptoCoin = typeof body?.cryptoCoin === "string" ? body.cryptoCoin.trim().toUpperCase() : null;
    const cryptoNetwork = typeof body?.cryptoNetwork === "string" ? body.cryptoNetwork.trim() : null;
    const cryptoAddress = typeof body?.cryptoAddress === "string" ? body.cryptoAddress.trim() : null;
    if (!Number.isFinite(amount) || amount <= 0 || amount !== Math.trunc(amount * 100) / 100) {
      return jsonResponse({ error: "Enter a valid withdrawal amount." }, 400);
    }
    if (!["mobile_money", "paypal", "crypto"].includes(method)) {
      return jsonResponse({ error: "Choose a valid withdrawal method." }, 400);
    }
    if (method === "mobile_money" && (!countryCode || !provider || !phone || !/^\+[1-9][0-9]{7,14}$/.test(phone))) {
      return jsonResponse({ error: "Complete the mobile money payout details." }, 400);
    }
    if (method === "paypal" && (!paypalEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(paypalEmail))) {
      return jsonResponse({ error: "Enter a valid PayPal email." }, 400);
    }
    if (method === "crypto" && (!cryptoCoin || !cryptoNetwork || !cryptoAddress || cryptoAddress.length < 20)) {
      return jsonResponse({ error: "Complete the crypto wallet details." }, 400);
    }

    const admin = createServiceClient();
    if (!await isAccountActive(admin, user.id)) {
      return jsonResponse({ error: "This account is suspended or banned." }, 403);
    }

    if (method === "mobile_money") {
      const { data: authUser, error: authUserError } = await admin.auth.admin.getUserById(user.id);
      if (authUserError) throw authUserError;
      if (authUser.user?.phone && authUser.user.phone !== phone) {
        return jsonResponse({ error: "Verify the phone number registered to this account." }, 403);
      }
    }

    const { data, error } = await admin.rpc("request_coin_withdrawal", {
      p_user_id: user.id,
      p_amount: amount,
      p_method: method,
      p_country_code: countryCode,
      p_provider: provider,
      p_phone: phone,
      p_paypal_email: paypalEmail,
      p_crypto_coin: cryptoCoin,
      p_crypto_network: cryptoNetwork,
      p_crypto_address: cryptoAddress,
    });
    if (error) {
      return jsonResponse({ error: error.message }, error.code === "40001" ? 409 : 400);
    }

    return jsonResponse({
      requestId: data.requestId,
      wallet: data.wallet,
    });
  } catch (error) {
    console.error("Withdrawal request failed.", error);
    return jsonResponse({ error: "Unable to submit the withdrawal request." }, 500);
  }
});
