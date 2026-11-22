import { supabase } from "@/integrations/supabase/client";
import { completePasswordChangeFn } from "@/integrations/supabase/user-admin";

/**
 * Sets the signed-in person's own password, then clears the "must change your
 * password" flag an administrator's temporary password may have set, and
 * refreshes the session so the app sees the change straight away.
 */
export async function setOwnPassword(password: string): Promise<void> {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;

  try {
    await completePasswordChangeFn();
  } catch {
    throw new Error(
      "Your password was changed, but we couldn't finish updating your account. Please sign out and sign in again.",
    );
  }
  await supabase.auth.refreshSession();
}
