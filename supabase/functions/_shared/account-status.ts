import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export async function isAccountActive(
  adminClient: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const { data, error } = await adminClient
    .from("account_admin_status")
    .select("expires_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return !data || (data.expires_at !== null && Date.parse(data.expires_at) <= Date.now());
}
