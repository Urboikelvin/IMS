/** Helpers for recognising the two "the app isn't set up yet" failures, so we can say so plainly. */

function messageOf(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return "";
}

/** The Supabase URL / keys aren't set (usually: there is no .env file yet). */
export function isMissingConfigError(error: unknown): boolean {
  return /Missing Supabase environment variable/i.test(messageOf(error));
}

/**
 * Postgres "column does not exist" (SQLSTATE 42703). Seen when the new code is
 * running against a database that hasn't had the latest migration applied yet.
 */
export function isMissingColumnError(error: unknown): boolean {
  if (error && typeof error === "object" && "code" in error) {
    if ((error as { code: unknown }).code === "42703") return true;
  }
  return /column .* does not exist/i.test(messageOf(error));
}
