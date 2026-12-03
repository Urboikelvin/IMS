import { isMissingColumnError } from "./config-error";

/** A member of the KAYA team: the owner can change things, staff can only look. */
export type PlatformRole = "owner" | "staff";

type QueryResult<T> = {
  data: T | null;
  error: { code?: string; message?: string } | null;
};

/**
 * Works out whether (and how) the signed-in person is on the KAYA team.
 * Returns null when they are not on it at all.
 *
 * `withRole` reads the role column; `legacy` only checks that a row exists. The
 * second one is the safety net for a database that hasn't had the platform_team
 * migration yet: there, everyone on the list was a full admin, so they count as
 * owners instead of being locked out.
 */
export async function fetchPlatformRole(
  withRole: () => PromiseLike<QueryResult<{ role: string }>>,
  legacy: () => PromiseLike<QueryResult<{ user_id: string }>>,
): Promise<PlatformRole | null> {
  const first = await withRole();
  if (!first.error) {
    if (!first.data) return null;
    return first.data.role === "owner" ? "owner" : "staff";
  }
  if (!isMissingColumnError(first.error)) throw first.error;

  const fallback = await legacy();
  if (fallback.error) throw fallback.error;
  return fallback.data ? "owner" : null;
}
