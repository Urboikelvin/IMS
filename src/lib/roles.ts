// Who may grant, change or remove which role. The database enforces the same
// rule (public.role_can_manage) so it holds even if someone bypasses the app;
// this copy drives the screens and the server functions.
//
//   Super Admin  → can manage every role
//   Head Staff   → can manage Admin and Staff only
//   everyone else → can manage no one
import type { AppRole } from "@/hooks/use-session";

export const ALL_ROLES: AppRole[] = ["super_admin", "head_staff", "admin", "staff"];

export function assignableRoles(caller: AppRole | null | undefined): AppRole[] {
  if (caller === "super_admin") return ALL_ROLES;
  if (caller === "head_staff") return ["admin", "staff"];
  return [];
}

export function canManageRole(caller: AppRole | null | undefined, target: AppRole): boolean {
  return assignableRoles(caller).includes(target);
}

export function roleLabel(role: AppRole): string {
  return role.replace("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 72; // the hashing algorithm ignores anything beyond 72 characters

/** Returns a plain-language problem with the password, or null when it is acceptable. */
export function passwordProblem(password: string, email?: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH)
    return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > MAX_PASSWORD_LENGTH)
    return `Use at most ${MAX_PASSWORD_LENGTH} characters.`;
  if (/^(.)\1+$/.test(password)) return "Don't repeat a single character.";
  if (email && password.toLowerCase() === email.trim().toLowerCase())
    return "Your password can't be your email address.";
  return null;
}
