import { describe, expect, it } from "vitest";
import { fetchPlatformRole } from "./platform-role";

const ok = <T>(data: T | null) => Promise.resolve({ data, error: null });
const fail = (error: { code?: string; message?: string }) => Promise.resolve({ data: null, error });
const never = () => {
  throw new Error("should not be called");
};

describe("fetchPlatformRole", () => {
  it("returns owner or staff from the role column", async () => {
    expect(await fetchPlatformRole(() => ok({ role: "owner" }), never)).toBe("owner");
    expect(await fetchPlatformRole(() => ok({ role: "staff" }), never)).toBe("staff");
  });

  it("returns null for someone who is not on the KAYA team", async () => {
    expect(await fetchPlatformRole(() => ok(null), never)).toBeNull();
  });

  it("treats an existing admin as owner when the database has no role column yet", async () => {
    const missing = { code: "42703", message: "column platform_admins.role does not exist" };
    expect(
      await fetchPlatformRole(
        () => fail(missing),
        () => ok({ user_id: "u1" }),
      ),
    ).toBe("owner");
  });

  it("still returns null for a non-admin on an un-upgraded database", async () => {
    const missing = { code: "42703", message: "column platform_admins.role does not exist" };
    expect(
      await fetchPlatformRole(
        () => fail(missing),
        () => ok(null),
      ),
    ).toBeNull();
  });

  it("does not hide real errors (e.g. permission problems)", async () => {
    const denied = { code: "42501", message: "permission denied for table platform_admins" };
    await expect(fetchPlatformRole(() => fail(denied), never)).rejects.toMatchObject({
      code: "42501",
    });
  });

  it("surfaces an error from the fallback query too", async () => {
    const missing = { code: "42703", message: "column platform_admins.role does not exist" };
    const boom = { code: "XX000", message: "boom" };
    await expect(
      fetchPlatformRole(
        () => fail(missing),
        () => fail(boom),
      ),
    ).rejects.toMatchObject({
      code: "XX000",
    });
  });
});
