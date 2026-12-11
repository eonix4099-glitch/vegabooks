import { createRoundOutcome, BET_LEVELS } from "../_shared/slot-engine.mjs";
import { isAccountActive } from "../_shared/account-status.ts";
import { createServiceClient, getAuthenticatedUser } from "../_shared/supabase.ts";
import { handleOptions, jsonResponse } from "../_shared/http.ts";

function secureRandom(): number {
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);
  return values[0] / 0x100000000;
}

Deno.serve(async (request: Request) => {
  const preflight = handleOptions(request);
  if (preflight) return preflight;
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  try {
    const user = await getAuthenticatedUser(request);
    if (!user) return jsonResponse({ error: "Sign in before playing for coins." }, 401);

    const body = await request.json();
    const requestedBet = Number(body?.bet);
    const requestedWallet = body?.wallet === "bonus" ? "bonus" : body?.wallet === "coins" ? "coins" : "";
    const requestId = typeof body?.requestId === "string" ? body.requestId : "";
    const cascadeEnabled = body?.cascadeEnabled;
    if (
      !BET_LEVELS.includes(requestedBet) ||
      !["coins", "bonus"].includes(requestedWallet) ||
      typeof cascadeEnabled !== "boolean"
    ) {
      return jsonResponse({ error: "Invalid bet or wallet selection." }, 400);
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
      return jsonResponse({ error: "Invalid spin request id." }, 400);
    }

    const admin = createServiceClient();
    if (!await isAccountActive(admin, user.id)) {
      return jsonResponse({ error: "This account is suspended or banned." }, 403);
    }

    const { data: existingSpin, error: existingError } = await admin
      .from("paid_spins")
      .select("bet, outcome, wallet_after")
      .eq("user_id", user.id)
      .eq("request_id", requestId)
      .maybeSingle();
    if (existingError) throw existingError;
    if (existingSpin) {
      return jsonResponse({
        bet: existingSpin.bet,
        outcome: existingSpin.outcome,
        wallet: existingSpin.wallet_after,
        alreadySettled: true,
      });
    }

    const { data: wallet, error: walletError } = await admin
      .from("coin_wallets")
      .select("*")
      .eq("user_id", user.id)
      .single();
    if (walletError) throw walletError;

    const isFreeSpin = wallet.free_spins_left > 0;
    const bet = isFreeSpin ? Number(wallet.free_spin_bet) : requestedBet;
    if (!BET_LEVELS.includes(bet)) throw new Error("Wallet contains an invalid free-spin bet.");
    const expiredBonus = wallet.bonus_expires_at &&
      new Date(wallet.bonus_expires_at).getTime() <= Date.now();
    const spinWallet = isFreeSpin
      ? wallet.free_spin_wallet
      : requestedWallet === "bonus" && expiredBonus
      ? "coins"
      : requestedWallet;
    const multiplier = isFreeSpin ? wallet.free_spin_multiplier : 1;
    const outcome = createRoundOutcome({
      bet,
      multiplier,
      cascadeEnabled,
      isFreeSpin,
      random: secureRandom,
    });

    const { data: settlement, error: settlementError } = await admin.rpc("settle_paid_spin", {
      p_user_id: user.id,
      p_request_id: requestId,
      p_expected_revision: wallet.revision,
      p_bet: bet,
      p_requested_wallet: spinWallet,
      p_outcome: outcome,
    });
    if (settlementError) {
      const conflict = settlementError.code === "40001";
      return jsonResponse({
        error: settlementError.message,
        code: settlementError.code,
      }, conflict ? 409 : 400);
    }

    return jsonResponse({
      bet,
      outcome: settlement.outcome,
      wallet: settlement.wallet,
      alreadySettled: settlement.already_settled,
    });
  } catch (error) {
    console.error("Paid spin failed.", error);
    return jsonResponse({ error: "Unable to complete this spin right now." }, 500);
  }
});
