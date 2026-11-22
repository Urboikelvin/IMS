import { describe, expect, it } from "vitest";
import {
  ALL_ROLES,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  assignableRoles,
  canManageRole,
  passwordProblem,
  roleLabel,
} from "./roles";

// These rules are mirrored by public.role_can_manage() in the database
// (supabase/migrations/20261104100000_roles_audit_and_limits.sql). If you change
// one side, change the other.
describe("role hierarchy", () => {
  it("lets a Super Admin manage every role", () => {
    expect(assignableRoles("super_admin")).toEqual(ALL_ROLES);
  });

  it("lets Head Staff manage only Admin and Staff", () => {
    expect(assignableRoles("head_staff")).toEqual(["admin", "staff"]);
    expect(canManageRole("head_staff", "super_admin")).toBe(false);
    expect(canManageRole("head_staff", "head_staff")).toBe(false);
  });

  it.each(["admin", "staff", null, undefined] as const)("gives %s no management rights", (role) => {
    expect(assignableRoles(role)).toEqual([]);
    for (const target of ALL_ROLES) expect(canManageRole(role, target)).toBe(false);
  });

  it("formats role labels", () => {
    expect(roleLabel("super_admin")).toBe("Super Admin");
    expect(roleLabel("head_staff")).toBe("Head Staff");
    expect(roleLabel("staff")).toBe("Staff");
  });
});

describe("passwordProblem", () => {
  it("accepts a reasonable password", () => {
    expect(passwordProblem("correct-horse-battery")).toBeNull();
  });

  it("enforces the length limits", () => {
    expect(passwordProblem("a".repeat(MIN_PASSWORD_LENGTH - 1))).toMatch(/at least/);
    expect(passwordProblem("ab".repeat(MAX_PASSWORD_LENGTH))).toMatch(/at most/);
    expect(passwordProblem("ab".repeat(MIN_PASSWORD_LENGTH))).toBeNull();
  });

  it("rejects a single repeated character", () => {
    expect(passwordProblem("a".repeat(12))).toMatch(/repeat/);
  });

  it("rejects the email address as the password, ignoring case and spaces", () => {
    expect(passwordProblem("Person@Example.com", " person@example.com ")).toMatch(/email/);
    expect(passwordProblem("Person@Example.com", "someone-else@example.com")).toBeNull();
  });
});
