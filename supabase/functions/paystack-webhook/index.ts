import { verifyPaystackSignature } from "../_shared/paystack-signature.mjs";
import { createServiceClient } from "../_shared/supabase.ts";
import { jsonResponse, requiredEnv } from "../_shared/http.ts";

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  try {
    const rawBody = new Uint8Array(await request.arrayBuffer());
    const signature = request.headers.get("Paystack-Signature") ?? "";
    if (!await verifyPaystackSignature(
      rawBody,
      signature,
      requiredEnv("PAYSTACK_WEBHOOK_SECRET"),
    )) {
      return jsonResponse({ error: "Invalid webhook signature." }, 401);
    }

    const event = JSON.parse(new TextDecoder().decode(rawBody));
    if (event?.event === "charge.failed") {
      const transaction = event.data;
      const reference = transaction?.reference;
      if (
        typeof reference !== "string" ||
        transaction?.status !== "failed" ||
        !Number.isSafeInteger(transaction?.amount) ||
        typeof transaction?.currency !== "string"
      ) {
        return jsonResponse({ error: "Invalid failed payment event." }, 400);
      }

      const admin = createServiceClient();
      const { data: purchase, error: purchaseError } = await admin
        .from("coin_purchases")
        .select("amount_minor, currency, status")
        .eq("reference", reference)
        .maybeSingle();
      if (purchaseError) throw purchaseError;
      if (!purchase) return jsonResponse({ error: "Purchase not found." }, 404);
      if (
        purchase.amount_minor !== transaction.amount ||
        purchase.currency !== transaction.currency
      ) {
        return jsonResponse({ error: "Payment amount does not match the purchase." }, 400);
      }
      if (purchase.status === "pending") {
        const { error: updateError } = await admin
          .from("coin_purchases")
          .update({ status: "failed" })
          .eq("reference", reference)
          .eq("status", "pending");
        if (updateError) throw updateError;
      }
      return jsonResponse({ received: true });
    }

    if (event?.event !== "charge.success") return jsonResponse({ received: true });

    const transaction = event.data;
    const reference = transaction?.reference;
    if (
      typeof reference !== "string" ||
      transaction?.status !== "success" ||
      !Number.isSafeInteger(transaction?.amount) ||
      typeof transaction?.currency !== "string"
    ) {
      return jsonResponse({ error: "Invalid successful payment event." }, 400);
    }

    const admin = createServiceClient();
    const { data: purchase, error: purchaseError } = await admin
      .from("coin_purchases")
      .select("amount_minor, currency, status")
      .eq("reference", reference)
      .maybeSingle();
    if (purchaseError) throw purchaseError;
    if (!purchase) return jsonResponse({ error: "Purchase not found." }, 404);
    if (
      purchase.amount_minor !== transaction.amount ||
      purchase.currency !== transaction.currency
    ) {
      return jsonResponse({ error: "Payment amount does not match the purchase." }, 400);
    }
    if (purchase.status === "failed") {
      return jsonResponse({ error: "Purchase is marked as failed." }, 409);
    }

    const { error: creditError } = await admin.rpc("credit_coin_purchase", {
      p_reference: reference,
      p_amount_minor: transaction.amount,
      p_currency: transaction.currency,
    });
    if (creditError) throw creditError;

    return jsonResponse({ received: true });
  } catch (error) {
    console.error("Paystack webhook processing failed.", error);
    return jsonResponse({ error: "Webhook processing failed." }, 500);
  }
});
