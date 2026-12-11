import { isAccountActive } from "../_shared/account-status.ts";
import {
  PRICE_TIER_MULTIPLIERS,
  PAYSTACK_SUPPORTED_CURRENCIES,
  PAYSTACK_MINIMUM_LOCAL_PRICES,
  getCoinBundles,
  getCountryPricing,
  roundToNearestTen,
} from "../_shared/coin-pricing.mjs";
import { createServiceClient, getAuthenticatedUser } from "../_shared/supabase.ts";
import { handleOptions, jsonResponse, requiredEnv } from "../_shared/http.ts";

Deno.serve(async (request: Request) => {
  const preflight = handleOptions(request);
  if (preflight) return preflight;
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  try {
    const user = await getAuthenticatedUser(request);
    if (!user?.email) return jsonResponse({ error: "Sign in before buying coins." }, 401);

    const body = await request.json();
    const tierMultiplier = Number(body?.tierMultiplier);
    if (!PRICE_TIER_MULTIPLIERS.includes(tierMultiplier)) {
      return jsonResponse({ error: "Choose a valid fixed coin bundle." }, 400);
    }

    const countryCode = typeof user.user_metadata?.country_code === "string"
      ? user.user_metadata.country_code.trim().toUpperCase()
      : "";
    if (!/^[A-Z]{2}$/.test(countryCode)) {
      return jsonResponse({ error: "Choose your country in your account details before buying coins." }, 400);
    }
    const pricing = getCountryPricing(countryCode);
    const bundle = getCoinBundles(countryCode).find((item) => item.multiplier === tierMultiplier);
    if (!bundle) return jsonResponse({ error: "The selected coin bundle is unavailable." }, 400);
    if (!bundle.paymentEligible) {
      if (!PAYSTACK_SUPPORTED_CURRENCIES.includes(pricing.currency)) {
        return jsonResponse({
          error: `Paystack does not currently support ${pricing.currency} checkout. This market's local pricing is shown, but purchases are unavailable.`,
        }, 422);
      }
      const minimum = PAYSTACK_MINIMUM_LOCAL_PRICES[pricing.currency];
      return jsonResponse({
        error: `Paystack's minimum ${pricing.currency} payment is ${minimum}. Choose a larger bundle.`,
      }, 400);
    }

    const enabledCurrencies = new Set(
      (Deno.env.get("PAYSTACK_ENABLED_CURRENCIES") ?? "KES")
        .split(",")
        .map((currency) => currency.trim().toUpperCase())
        .filter(Boolean),
    );
    if (!enabledCurrencies.has(pricing.currency)) {
      return jsonResponse({
        error: `Payments in ${pricing.currency} are not enabled for this Paystack merchant account yet.`,
      }, 422);
    }

    const admin = createServiceClient();
    if (!await isAccountActive(admin, user.id)) {
      return jsonResponse({ error: "This account is suspended or banned." }, 403);
    }

    const callbackUrl = requiredEnv("PUBLIC_APP_URL");
    const paystackSecret = requiredEnv("PAYSTACK_SECRET_KEY");
    const reference = `coin-${crypto.randomUUID()}`;
    const amountMinor = bundle.amountMinor;
    const amountLocal = bundle.amount;
    const coins = roundToNearestTen(pricing.baseCoins * tierMultiplier);
    if (
      !Number.isSafeInteger(amountMinor) ||
      amountMinor <= 0 ||
      amountMinor > 99_999_999_999_999 ||
      !Number.isSafeInteger(coins) ||
      coins <= 0 ||
      coins % 10 !== 0
    ) {
      return jsonResponse({ error: "The selected bundle has invalid pricing." }, 400);
    }

    const { error: insertError } = await admin.from("coin_purchases").insert({
      user_id: user.id,
      reference,
      amount_minor: amountMinor,
      amount_local: amountLocal,
      country_code: countryCode,
      coins,
      currency: pricing.currency,
      status: "pending",
    });
    if (insertError) {
      console.error("Could not create pending coin purchase.", insertError);
      return jsonResponse({ error: "Unable to start this purchase. Try again." }, 500);
    }

    const paystackResponse = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${paystackSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: user.email,
        amount: String(amountMinor),
        currency: pricing.currency,
        reference,
        callback_url: callbackUrl,
        metadata: {
          user_id: user.id,
          country_code: countryCode,
          coins,
          purpose: "aetheria_coin_purchase",
        },
      }),
    });
    const result = await paystackResponse.json();
    if (
      !paystackResponse.ok ||
      result?.status !== true ||
      typeof result?.data?.access_code !== "string" ||
      !result.data.access_code ||
      result?.data?.reference !== reference
    ) {
      const { error: updateError } = await admin
        .from("coin_purchases")
        .update({ status: "failed" })
        .eq("reference", reference);
      if (updateError) console.error("Could not mark the failed coin purchase.", updateError);
      console.error("Paystack did not initialize the coin purchase.", {
        status: paystackResponse.status,
        message: result?.message,
        currency: pricing.currency,
      });
      return jsonResponse({
        error: `Paystack could not start a ${pricing.currency} checkout. Check that this currency and its payment methods are enabled for the merchant account.`,
      }, 502);
    }

    return jsonResponse({
      accessCode: result.data.access_code,
      reference,
      countryCode,
      currency: pricing.currency,
      amount: amountLocal,
      coins,
      tierMultiplier,
    });
  } catch (error) {
    console.error("Coin purchase initialization failed.", error);
    return jsonResponse({ error: "Unable to start checkout. Try again later." }, 500);
  }
});
