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
    const amountKes = Number(body?.amountKes);
    const amountMinor = Math.round(amountKes * 100);
    if (
      !Number.isFinite(amountKes) ||
      amountKes < 50 ||
      !Number.isSafeInteger(amountMinor) ||
      amountMinor < 5000 ||
      amountMinor > 99_999_999_999_999 ||
      Math.abs(amountMinor / 100 - amountKes) > Number.EPSILON * Math.max(1, amountKes)
    ) {
      return jsonResponse({ error: "Enter a valid purchase amount of at least KES 50." }, 400);
    }

    const callbackUrl = requiredEnv("PUBLIC_APP_URL");
    const paystackSecret = requiredEnv("PAYSTACK_SECRET_KEY");
    const reference = `coin-${crypto.randomUUID()}`;
    const coins = Number((amountMinor / 100).toFixed(2));
    const admin = createServiceClient();

    const { error: insertError } = await admin.from("coin_purchases").insert({
      user_id: user.id,
      reference,
      amount_kes_minor: amountMinor,
      coins,
      currency: "KES",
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
        currency: "KES",
        reference,
        callback_url: callbackUrl,
        metadata: {
          user_id: user.id,
          coins,
          purpose: "aetheria_coin_purchase",
        },
      }),
    });
    const result = await paystackResponse.json();
    if (!paystackResponse.ok || result?.status !== true || !result?.data?.authorization_url) {
      const { error: updateError } = await admin
        .from("coin_purchases")
        .update({ status: "failed" })
        .eq("reference", reference);
      if (updateError) console.error("Could not mark the failed coin purchase.", updateError);
      console.error("Paystack did not initialize the coin purchase.", {
        status: paystackResponse.status,
        message: result?.message,
      });
      return jsonResponse({ error: "Paystack could not start checkout. Try again later." }, 502);
    }

    return jsonResponse({
      authorizationUrl: result.data.authorization_url,
      reference,
    });
  } catch (error) {
    console.error("Coin purchase initialization failed.", error);
    return jsonResponse({ error: "Unable to start checkout. Try again later." }, 500);
  }
});
