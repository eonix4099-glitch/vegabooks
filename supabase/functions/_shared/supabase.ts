import { createClient, type SupabaseClient, type User } from "npm:@supabase/supabase-js@2";
import { requiredEnv } from "./http.ts";

export function createServiceClient(): SupabaseClient {
  return createClient(
    requiredEnv("SUPABASE_URL"),
    requiredEnv("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
}

export async function getAuthenticatedUser(request: Request): Promise<User | null> {
  const authorization = request.headers.get("Authorization");
  if (!authorization) return null;

  const client = createClient(
    requiredEnv("SUPABASE_URL"),
    requiredEnv("SUPABASE_ANON_KEY"),
    {
      global: { headers: { Authorization: authorization } },
      auth: { autoRefreshToken: false, persistSession: false },
    },
  );
  const { data, error } = await client.auth.getUser();
  if (error) {
    console.error("Supabase could not validate the supplied user session.", error);
    return null;
  }
  return data.user;
}
