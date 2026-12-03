import { describe, expect, it } from "vitest";
import { isMissingColumnError, isMissingConfigError } from "./config-error";

describe("isMissingConfigError", () => {
  it("recognises the missing-.env error thrown by the Supabase client", () => {
    const error = new Error(
      "Missing Supabase environment variable(s): SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY. Set them in your .env file.",
    );
    expect(isMissingConfigError(error)).toBe(true);
  });

  it("ignores unrelated errors", () => {
    expect(isMissingConfigError(new Error("network down"))).toBe(false);
    expect(isMissingConfigError(null)).toBe(false);
    expect(isMissingConfigError(undefined)).toBe(false);
  });
});

describe("isMissingColumnError", () => {
  it("recognises Postgres 'column does not exist' by code", () => {
    expect(isMissingColumnError({ code: "42703", message: "anything" })).toBe(true);
  });

  it("recognises it by message when there is no code", () => {
    expect(isMissingColumnError({ message: "column platform_admins.role does not exist" })).toBe(
      true,
    );
  });

  it("does not treat other database errors as a missing column", () => {
    expect(isMissingColumnError({ code: "42501", message: "permission denied" })).toBe(false);
    expect(isMissingColumnError({ code: "23505", message: "duplicate key" })).toBe(false);
    expect(isMissingColumnError(null)).toBe(false);
  });
});
