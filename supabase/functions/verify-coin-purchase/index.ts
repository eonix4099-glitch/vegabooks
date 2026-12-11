import { isAccountActive } from "../_shared/account-status.ts";
import { createServiceClient, getAuthenticatedUser } from "../_shared/supabase.ts";
import { handleOptions, jsonResponse, requiredEnv } from "../_shared/http.ts";

Deno.serve(async (request: Request) => {
  const preflight = handleOptions(request);
  if (preflight) return preflight;
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  try {
    const user = await getAuthenticatedUser(request);
    if (!user) return jsonResponse({ error: "Sign in to verify this purchase." }, 401);

    const body = await request.json();
    const reference = typeof body?.reference === "string" ? body.reference : "";
    if (!/^[a-zA-Z0-9.= -]{1,100}$/.test(reference)) {
      return jsonResponse({ error: "Invalid payment reference." }, 400);
    }

    const admin = createServiceClient();
    if (!await isAccountActive(admin, user.id)) {
      return jsonResponse({ error: "This account is suspended or banned." }, 403);
    }

    const { data: purchase, error: purchaseError } = await admin
      .from("coin_purchases")
      .select("user_id, amount_minor, currency, status")
      .eq("reference", reference)
      .eq("user_id", user.id)
      .maybeSingle();
    if (purchaseError) {
      console.error("Could not load the pending coin purchase.", purchaseError);
      return jsonResponse({ error: "Unable to verify this purchase right now." }, 500);
    }
    if (!purchase) return jsonResponse({ error: "Purchase not found for this account." }, 404);

    if (purchase.status === "paid") {
      const { data: wallet, error: walletError } = await admin
        .from("coin_wallets")
        .select("*")
        .eq("user_id", user.id)
        .single();
      if (walletError) throw walletError;
      return jsonResponse({ status: "paid", wallet });
    }
    if (purchase.status !== "pending") {
      return jsonResponse({ status: purchase.status });
    }

    const paystackResponse = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      { headers: { Authorization: `Bearer ${requiredEnv("PAYSTACK_SECRET_KEY")}` } },
    );
    const result = await paystackResponse.json();
    if (!paystackResponse.ok || result?.status !== true) {
      console.error("Paystack verification request failed.", {
        status: paystackResponse.status,
        message: result?.message,
      });
      return jsonResponse({ error: "Paystack could not verify this purchase yet." }, 502);
    }

    const transaction = result.data;
    if (
      transaction?.status === "failed" &&
      transaction?.reference === reference &&
      transaction?.amount === purchase.amount_minor &&
      transaction?.currency === purchase.currency
    ) {
      const { error: failError } = await admin
        .from("coin_purchases")
        .update({ status: "failed" })
        .eq("reference", reference)
        .eq("user_id", user.id)
        .eq("status", "pending");
      if (failError) throw failError;
      return jsonResponse({ status: "failed" });
    }

    if (
      transaction?.status !== "success" ||
      transaction?.reference !== reference ||
      transaction?.amount !== purchase.amount_minor ||
      transaction?.currency !== purchase.currency
    ) {
      return jsonResponse({ status: transaction?.status ?? "pending" }, 202);
    }

    const { data: creditResult, error: creditError } = await admin.rpc("credit_coin_purchase", {
      p_reference: reference,
      p_amount_minor: transaction.amount,
      p_currency: transaction.currency,
    });
    if (creditError) {
      console.error("Verified purchase could not be credited.", creditError);
      return jsonResponse({ error: "Payment verified, but coin credit is pending. Contact support." }, 500);
    }

    return jsonResponse({
      status: "paid",
      wallet: creditResult.wallet,
      alreadyCredited: creditResult.already_credited,
    });
  } catch (error) {
    console.error("Coin purchase verification failed.", error);
    return jsonResponse({ error: "Unable to verify this purchase right now." }, 500);
  }
});
