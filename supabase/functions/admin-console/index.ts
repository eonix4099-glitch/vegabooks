import { createServiceClient, getAuthenticatedUser } from "../_shared/supabase.ts";
import { handleOptions, jsonResponse } from "../_shared/http.ts";

const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PAGE_SIZE = 50;
const MAX_WALLET_AMOUNT = 999999999999.99;
const SUSPENSION_DURATIONS: Record<string, { hours: number; authDuration: string }> = {
  "1h": { hours: 1, authDuration: "1h" },
  "24h": { hours: 24, authDuration: "24h" },
  "7d": { hours: 168, authDuration: "168h" },
  "30d": { hours: 720, authDuration: "720h" },
};

function configuredAdminIds(): Set<string> | null {
  const rawIds = Deno.env.get("ADMIN_USER_IDS");
  if (!rawIds) return null;
  const ids = rawIds.split(",").map((id) => id.trim().toLowerCase()).filter(Boolean);
  if (!ids.length || ids.some((id) => !USER_ID_PATTERN.test(id))) return null;
  return new Set(ids);
}

function requestedPage(value: unknown): number {
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 && page <= 1000 ? page : 1;
}

async function loadAccounts(admin: ReturnType<typeof createServiceClient>, page: number) {
  const { data, error } = await admin.auth.admin.listUsers({ page, perPage: PAGE_SIZE });
  if (error) throw error;

  const users = data.users;
  const userIds = users.map((user) => user.id);
  if (!userIds.length) return { accounts: [], page, pageSize: PAGE_SIZE, hasMore: false };

  const [statuses, wallets, referralCodes] = await Promise.all([
    admin.from("account_admin_status")
      .select("user_id,status,reason,expires_at,updated_at")
      .in("user_id", userIds),
    admin.from("coin_wallets")
      .select("user_id,balance,bonus_balance")
      .in("user_id", userIds),
    admin.from("referral_codes")
      .select("user_id,code")
      .in("user_id", userIds),
  ]);
  if (statuses.error) throw statuses.error;
  if (wallets.error) throw wallets.error;
  if (referralCodes.error) throw referralCodes.error;

  const statusByUser = new Map((statuses.data || []).map((status) => [status.user_id, status]));
  const walletByUser = new Map((wallets.data || []).map((wallet) => [wallet.user_id, wallet]));
  const referralByUser = new Map((referralCodes.data || []).map((entry) => [entry.user_id, entry.code]));

  return {
    accounts: users.map((user) => {
      const savedStatus = statusByUser.get(user.id);
      const isSuspended = savedStatus &&
        (!savedStatus.expires_at || Date.parse(savedStatus.expires_at) > Date.now());
      const wallet = walletByUser.get(user.id);
      return {
        id: user.id,
        email: user.email || "",
        phone: user.phone || "",
        createdAt: user.created_at,
        lastSignInAt: user.last_sign_in_at || null,
        status: isSuspended ? savedStatus.status : "active",
        reason: isSuspended ? savedStatus.reason : "",
        expiresAt: isSuspended ? savedStatus.expires_at : null,
        balance: wallet?.balance ?? 0,
        bonusBalance: wallet?.bonus_balance ?? 0,
        referralCode: referralByUser.get(user.id) || "",
      };
    }),
    page,
    pageSize: PAGE_SIZE,
    hasMore: users.length === PAGE_SIZE,
  };
}

async function loadPayments(admin: ReturnType<typeof createServiceClient>, page: number) {
  const start = (page - 1) * PAGE_SIZE;
  const { data, count, error } = await admin
    .from("coin_purchases")
    .select("id,user_id,reference,amount_minor,amount_local,country_code,coins,currency,status,bonus_awarded,created_at,paid_at", {
      count: "exact",
    })
    .order("created_at", { ascending: false })
    .range(start, start + PAGE_SIZE - 1);
  if (error) throw error;
  return { payments: data || [], total: count || 0, page, pageSize: PAGE_SIZE };
}

async function loadReferrals(
  admin: ReturnType<typeof createServiceClient>,
  page: number,
  status: string,
  search: string,
) {
  const { data, error } = await admin.rpc("admin_referral_dashboard", {
    p_page: page,
    p_page_size: PAGE_SIZE,
    p_status: status,
    p_search: search,
  });
  if (error) throw error;
  return data;
}

async function setAccountStatus(
  admin: ReturnType<typeof createServiceClient>,
  actorId: string,
  adminIds: Set<string>,
  body: Record<string, unknown>,
) {
  const targetId = typeof body.userId === "string" ? body.userId.toLowerCase() : "";
  const action = body.action;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!USER_ID_PATTERN.test(targetId)) {
    return jsonResponse({ error: "Select a valid account." }, 400);
  }
  if (adminIds.has(targetId)) {
    return jsonResponse({ error: "Admin accounts cannot be suspended or banned here." }, 400);
  }
  if (reason.length < 3 || reason.length > 500) {
    return jsonResponse({ error: "Enter a reason between 3 and 500 characters." }, 400);
  }

  const { data: target, error: targetError } = await admin.auth.admin.getUserById(targetId);
  if (targetError) throw targetError;
  if (!target.user) return jsonResponse({ error: "Account not found." }, 404);

  let expiresAt: string | null = null;
  if (action === "suspend") {
    const duration = typeof body.duration === "string" ? SUSPENSION_DURATIONS[body.duration] : null;
    if (!duration) return jsonResponse({ error: "Choose a valid suspension duration." }, 400);
    expiresAt = new Date(Date.now() + duration.hours * 60 * 60 * 1000).toISOString();
    const { error } = await admin.from("account_admin_status").upsert({
      user_id: targetId,
      status: "suspended",
      reason,
      expires_at: expiresAt,
      updated_by: actorId,
      updated_at: new Date().toISOString(),
    });
    if (error) throw error;

    const { error: banError } = await admin.auth.admin.updateUserById(targetId, {
      ban_duration: duration.authDuration,
    });
    if (banError) {
      console.error("The application suspension was saved, but the Supabase sign-in ban failed.", banError);
      return jsonResponse({ error: "Suspension saved, but sign-in could not be blocked. Retry or contact support." }, 502);
    }
  } else if (action === "ban") {
    const { error } = await admin.from("account_admin_status").upsert({
      user_id: targetId,
      status: "banned",
      reason,
      expires_at: null,
      updated_by: actorId,
      updated_at: new Date().toISOString(),
    });
    if (error) throw error;

    const { error: banError } = await admin.auth.admin.updateUserById(targetId, {
      ban_duration: "876000h",
    });
    if (banError) {
      console.error("The application ban was saved, but the Supabase sign-in ban failed.", banError);
      return jsonResponse({ error: "Ban saved, but sign-in could not be blocked. Retry or contact support." }, 502);
    }
  } else if (action === "restore") {
    const { error: unbanError } = await admin.auth.admin.updateUserById(targetId, {
      ban_duration: "none",
    });
    if (unbanError) throw unbanError;

    const { error } = await admin.from("account_admin_status").delete().eq("user_id", targetId);
    if (error) throw error;
  } else {
    return jsonResponse({ error: "Choose suspend, ban, or restore." }, 400);
  }

  const { error: auditError } = await admin.from("admin_action_log").insert({
    actor_user_id: actorId,
    target_user_id: targetId,
    action,
    reason,
    details: { expires_at: expiresAt },
  });
  if (auditError) throw auditError;

  return jsonResponse({ success: true, action, userId: targetId, expiresAt });
}

function walletAdjustmentAmount(value: unknown): string | null {
  const raw = typeof value === "string"
    ? value.trim()
    : typeof value === "number" && Number.isFinite(value)
    ? String(value)
    : "";
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(raw)) return null;
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount > MAX_WALLET_AMOUNT) return null;
  return amount.toFixed(2);
}

function referralBonusPercent(value: unknown): string | null {
  const raw = typeof value === "string"
    ? value.trim()
    : typeof value === "number" && Number.isFinite(value)
    ? String(value)
    : "";
  if (!/^\d{1,2}(?:\.\d{1,2})?$/.test(raw)) return null;
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount > 50) return null;
  return amount.toFixed(2);
}

function referralBonusCap(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  const raw = typeof value === "string"
    ? value.trim()
    : typeof value === "number" && Number.isFinite(value)
    ? String(value)
    : value === null ? "" : undefined;
  if (raw === undefined) return undefined;
  if (!raw) return null;
  const amount = walletAdjustmentAmount(raw);
  if (amount === null || Number(amount) % 10 !== 0) return undefined;
  return amount;
}

async function updateReferralConfig(
  admin: ReturnType<typeof createServiceClient>,
  actorId: string,
  body: Record<string, unknown>,
) {
  const bonusPercent = referralBonusPercent(body.bonusPercent);
  const maxPerDeposit = referralBonusCap(body.maxBonusPerDeposit);
  const maxPerReferredUser = referralBonusCap(body.maxBonusPerReferredUser);
  const maxPerReferrer = referralBonusCap(body.maxBonusPerReferrer);
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (
    bonusPercent === null ||
    maxPerDeposit === undefined ||
    maxPerReferredUser === undefined ||
    maxPerReferrer === undefined
  ) {
    return jsonResponse({
      error: "Enter a bonus percentage from 0% to 50% and caps in multiples of 10 coins, or leave a cap blank.",
    }, 400);
  }
  if (reason.length < 3 || reason.length > 500) {
    return jsonResponse({ error: "Enter a reason between 3 and 500 characters." }, 400);
  }

  const { data, error } = await admin.rpc("admin_update_referral_config", {
    p_actor_user_id: actorId,
    p_bonus_percent: bonusPercent,
    p_max_bonus_per_deposit: maxPerDeposit,
    p_max_bonus_per_referred_user: maxPerReferredUser,
    p_max_bonus_per_referrer: maxPerReferrer,
    p_reason: reason,
  });
  if (error?.code === "22023") return jsonResponse({ error: error.message }, 400);
  if (error) throw error;
  return jsonResponse({ success: true, config: data });
}

async function moderateReferral(
  admin: ReturnType<typeof createServiceClient>,
  actorId: string,
  body: Record<string, unknown>,
) {
  const referralId = typeof body.referralId === "string" ? body.referralId.toLowerCase() : "";
  const moderationAction = typeof body.moderationAction === "string" ? body.moderationAction : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!USER_ID_PATTERN.test(referralId)) {
    return jsonResponse({ error: "Select a valid referral." }, 400);
  }
  if (!["flag", "unflag", "revoke"].includes(moderationAction)) {
    return jsonResponse({ error: "Choose flag, unflag, or revoke." }, 400);
  }
  if (reason.length < 3 || reason.length > 500) {
    return jsonResponse({ error: "Enter a reason between 3 and 500 characters." }, 400);
  }

  const { data, error } = await admin.rpc("admin_moderate_referral", {
    p_actor_user_id: actorId,
    p_referral_id: referralId,
    p_action: moderationAction,
    p_reason: reason,
  });
  if (error?.code === "22023") return jsonResponse({ error: error.message }, 400);
  if (error?.code === "P0002") return jsonResponse({ error: error.message }, 404);
  if (error) throw error;
  return jsonResponse({ success: true, result: data });
}

async function adjustWallet(
  admin: ReturnType<typeof createServiceClient>,
  actorId: string,
  adminIds: Set<string>,
  body: Record<string, unknown>,
) {
  const targetId = typeof body.userId === "string" ? body.userId.toLowerCase() : "";
  if (!USER_ID_PATTERN.test(targetId)) {
    return jsonResponse({ error: "Select a valid account." }, 400);
  }
  if (adminIds.has(targetId)) {
    return jsonResponse({ error: "Admin accounts cannot be adjusted here." }, 400);
  }

  const coins = walletAdjustmentAmount(body.coins);
  const bonus = walletAdjustmentAmount(body.bonus);
  if (coins === null || bonus === null) {
    return jsonResponse({ error: "Enter coin and bonus amounts with no more than two decimal places." }, 400);
  }
  if (Number(coins) === 0 && Number(bonus) === 0) {
    return jsonResponse({ error: "Add a positive coin or bonus amount." }, 400);
  }

  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason.length < 3 || reason.length > 500) {
    return jsonResponse({ error: "Enter a reason between 3 and 500 characters." }, 400);
  }

  const { data: target, error: targetError } = await admin.auth.admin.getUserById(targetId);
  if (targetError) throw targetError;
  if (!target.user) return jsonResponse({ error: "Account not found." }, 404);

  const { data, error } = await admin.rpc("admin_adjust_coin_wallet", {
    p_actor_user_id: actorId,
    p_target_user_id: targetId,
    p_coins: coins,
    p_bonus: bonus,
    p_reason: reason,
  });
  if (error?.code === "22003") {
    return jsonResponse({ error: "The adjustment exceeds the supported wallet balance." }, 400);
  }
  if (error?.code === "22023") {
    return jsonResponse({ error: error.message }, 400);
  }
  if (error) throw error;

  return jsonResponse({
    success: true,
    userId: targetId,
    coinsAdded: coins,
    bonusAdded: bonus,
    wallet: data?.wallet,
  });
}

Deno.serve(async (request: Request) => {
  const preflight = handleOptions(request);
  if (preflight) return preflight;
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  try {
    const user = await getAuthenticatedUser(request);
    if (!user) return jsonResponse({ error: "Sign in to use the admin console." }, 401);

    const adminIds = configuredAdminIds();
    if (!adminIds) {
      return jsonResponse({ error: "Admin access is not configured. Set ADMIN_USER_IDS in Supabase secrets." }, 503);
    }
    if (!adminIds.has(user.id.toLowerCase())) {
      return jsonResponse({ error: "This account is not authorized to use the admin console." }, 403);
    }

    const body = await request.json();
    const admin = createServiceClient();
    if (body?.action === "accounts") {
      return jsonResponse(await loadAccounts(admin, requestedPage(body.page)));
    }
    if (body?.action === "payments") {
      return jsonResponse(await loadPayments(admin, requestedPage(body.page)));
    }
    if (body?.action === "referrals") {
      const status = typeof body.status === "string" ? body.status : "all";
      if (!["all", "no_deposit", "pending_live_balance", "credited", "voided"].includes(status)) {
        return jsonResponse({ error: "Choose a valid referral status filter." }, 400);
      }
      const search = typeof body.search === "string" ? body.search.trim() : "";
      if (search.length > 120) {
        return jsonResponse({ error: "Referral search is too long." }, 400);
      }
      return jsonResponse(await loadReferrals(admin, requestedPage(body.page), status, search));
    }
    if (body?.action === "update-referral-config") {
      return await updateReferralConfig(admin, user.id, body);
    }
    if (body?.action === "moderate-referral") {
      return await moderateReferral(admin, user.id, body);
    }
    if (["suspend", "ban", "restore"].includes(body?.action)) {
      return await setAccountStatus(admin, user.id, adminIds, body);
    }
    if (body?.action === "adjust-wallet") {
      return await adjustWallet(admin, user.id, adminIds, body);
    }
    return jsonResponse({ error: "Unknown admin action." }, 400);
  } catch (error) {
    console.error("Admin console request failed.", error);
    return jsonResponse({ error: "The admin request could not be completed." }, 500);
  }
});
