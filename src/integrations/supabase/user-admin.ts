// Privileged operations. These run as TanStack Start server functions so the
// service-role Supabase client never reaches the browser.
//
// RULES enforced here (on top of the database's row-level security):
//   - The caller's organization is always looked up on the server from their
//     verified identity. It is never accepted from the client.
//   - Tenant leaders can only create/remove people inside their OWN
//     organization, and only roles their own role may manage
//     (Super Admin: every role; Head Staff: Admin and Staff).
//   - Only the platform OWNER can onboard a new client organization or manage the
//     KAYA team. KAYA staff (platform_admins with role "staff") are read-only.
//   - Every input is validated against a schema before anything runs.
//
// NOTE: this file is imported from client route code, so it must NOT top-level
// import client.server.ts (the service-role client). That module is only
// imported inside the server-only handler bodies below.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { AppRole } from "@/hooks/use-session";
import { isMissingColumnError } from "@/lib/config-error";
import { canManageRole, passwordProblem, roleLabel } from "@/lib/roles";

type AdminClient = typeof import("@/integrations/supabase/client.server").supabaseAdmin;

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

const roleSchema = z.enum(["super_admin", "head_staff", "admin", "staff"]);

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, "That email address is too long.")
  .email("Enter a valid email address.");

const passwordSchema = z.string().superRefine((value, ctx) => {
  const problem = passwordProblem(value);
  if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
});

const optionalText = (max: number) =>
  z.string().trim().max(max, `Keep this under ${max} characters.`).nullish();

const createUserSchema = z.object({
  name: z.string().trim().max(120, "The name is too long."),
  email: emailSchema,
  password: passwordSchema,
  role: roleSchema,
  departmentId: z.string().uuid().nullable(),
});

const removeUserSchema = z.object({ userId: z.string().uuid() });

const addPlatformStaffSchema = z.object({
  name: z.string().trim().max(120, "The name is too long."),
  email: emailSchema,
  password: passwordSchema,
});

const removePlatformStaffSchema = z.object({ userId: z.string().uuid() });

const createOrganizationSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Client name is required.")
    .max(120, "The client name is too long."),
  contactName: optionalText(120),
  contactEmail: optionalText(254),
  contactPhone: optionalText(40),
  subscriptionEndsOn: z
    .union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date.")])
    .nullish(),
  adminName: z.string().trim().max(120, "The name is too long."),
  adminEmail: emailSchema,
  adminPassword: passwordSchema,
});

function parseInput<S extends z.ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success)
    throw new Error(result.error.issues[0]?.message ?? "That request wasn't valid.");
  return result.data;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function needsDepartment(role: AppRole) {
  return role === "admin" || role === "staff";
}

function isHeadStaffOrAbove(role: AppRole | undefined) {
  return role === "head_staff" || role === "super_admin";
}

function clean(value: string | null | undefined) {
  const trimmed = (value ?? "").trim();
  return trimmed === "" ? null : trimmed;
}

/** Who is calling, which organization they belong to, and whether it is active. */
async function getCaller(admin: AdminClient, userId: string) {
  const { data: roleRow, error } = await admin
    .from("user_roles")
    .select("role, organization_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!roleRow) return { role: undefined, organizationId: null as string | null, orgActive: false };

  const { data: org, error: orgError } = await admin
    .from("organizations")
    .select("status")
    .eq("id", roleRow.organization_id)
    .maybeSingle();
  if (orgError) throw new Error(orgError.message);

  return {
    role: roleRow.role as AppRole,
    organizationId: roleRow.organization_id as string | null,
    orgActive: org?.status === "active",
  };
}

async function requireOrgLeader(admin: AdminClient, userId: string) {
  const caller = await getCaller(admin, userId);
  if (!isHeadStaffOrAbove(caller.role) || !caller.organizationId) {
    throw new Error("Forbidden: only Head Staff or Super Admin can manage users.");
  }
  if (!caller.orgActive) {
    throw new Error("Your organization's access is currently suspended.");
  }
  return { role: caller.role as AppRole, organizationId: caller.organizationId };
}

/** Only the platform owner may change anything on the platform. KAYA staff can only look. */
async function requirePlatformOwner(admin: AdminClient, userId: string) {
  const { data, error } = await admin
    .from("platform_admins")
    .select("role")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    // Database not upgraded yet (no "role" column): before roles existed, every
    // platform admin could do everything, so keep onboarding clients working.
    if (isMissingColumnError(error)) {
      const legacy = await admin
        .from("platform_admins")
        .select("user_id")
        .eq("user_id", userId)
        .maybeSingle();
      if (legacy.error) throw new Error(legacy.error.message);
      if (!legacy.data) throw new Error("Forbidden: only the platform owner can do this.");
      return;
    }
    throw new Error(error.message);
  }
  if (!data || data.role !== "owner") {
    throw new Error("Forbidden: only the platform owner can do this.");
  }
}

const TEAM_NEEDS_MIGRATION =
  "The KAYA team needs a database update first: run supabase/migrations/20261123100000_platform_team.sql, then try again.";

// Rate limiting for sensitive actions. Protects against a compromised session
// hammering these endpoints — Supabase's own Auth limits don't cover custom
// server functions. The check-and-record happens in ONE database call, so a
// burst of parallel requests can't all slip under the limit.
const RATE_LIMIT_WINDOW_MINUTES = 10;
const RATE_LIMIT_MAX_ACTIONS = 10;

async function enforceRateLimit(admin: AdminClient, userId: string, action: string) {
  const { data, error } = await admin.rpc("consume_rate_limit", {
    _user_id: userId,
    _action: action,
    _max: RATE_LIMIT_MAX_ACTIONS,
    _window_minutes: RATE_LIMIT_WINDOW_MINUTES,
  });
  if (error) {
    throw new Error(
      "The server isn't fully set up yet. Apply the latest database migration and try again.",
    );
  }
  if (data !== true) {
    throw new Error("Too many actions in a short time. Please wait a few minutes and try again.");
  }
}

/** Server-side audit entry for actions that run with the service key (the database records everyone else's). */
async function recordAudit(
  admin: AdminClient,
  entry: {
    userId: string;
    organizationId: string | null;
    action: string;
    entity: string;
    entityId: string | null;
    details: unknown;
  },
) {
  const { error } = await admin.from("audit_log").insert({
    user_id: entry.userId,
    organization_id: entry.organizationId,
    action: entry.action,
    entity: entry.entity,
    entity_id: entry.entityId,
    details: entry.details as never,
  });
  if (error) console.error("[audit] could not record", entry.action, error.message);
}

// ---------------------------------------------------------------------------
// Server functions
// ---------------------------------------------------------------------------

export const createUserFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => parseInput(createUserSchema, data))
  .handler(async ({ data, context }) => {
    const email = data.email;
    const name = data.name || email.split("@")[0];
    const problem = passwordProblem(data.password, email);
    if (problem) throw new Error(problem);
    if (needsDepartment(data.role) && !data.departmentId) {
      throw new Error("A department is required for Admin and Staff roles.");
    }

    // Service-role client — only ever imported here, never at module scope.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const caller = await requireOrgLeader(supabaseAdmin, context.userId);

    if (!canManageRole(caller.role, data.role)) {
      throw new Error(`Your role can't create a ${roleLabel(data.role)} account.`);
    }

    // The department must belong to the caller's own organization.
    let departmentId: string | null = null;
    if (needsDepartment(data.role)) {
      const { data: dept, error: deptError } = await supabaseAdmin
        .from("departments")
        .select("id")
        .eq("id", data.departmentId as string)
        .eq("organization_id", caller.organizationId)
        .maybeSingle();
      if (deptError) throw new Error(deptError.message);
      if (!dept) throw new Error("Choose a department from your own organization.");
      departmentId = dept.id;
    }

    await enforceRateLimit(supabaseAdmin, context.userId, "user_create");

    const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
      email,
      password: data.password,
      email_confirm: true,
      user_metadata: { name },
      // The person must choose their own password the first time they sign in.
      app_metadata: { must_change_password: true },
    });
    if (createError) throw new Error(createError.message);

    const newUserId = created.user?.id;
    if (!newUserId) throw new Error("User creation did not return a user id.");

    // Sign-ups no longer get a default role, so grant it explicitly — tied to
    // the CALLER's organization, never one supplied by the client.
    const { error: roleError } = await supabaseAdmin.from("user_roles").upsert(
      {
        user_id: newUserId,
        role: data.role,
        department_id: departmentId,
        organization_id: caller.organizationId,
      },
      { onConflict: "user_id" },
    );
    if (roleError) {
      // Don't leave an account that can sign in but belongs nowhere.
      await supabaseAdmin.auth.admin.deleteUser(newUserId);
      throw new Error(roleError.message);
    }

    await recordAudit(supabaseAdmin, {
      userId: context.userId,
      organizationId: caller.organizationId,
      action: "user.create",
      entity: "user_roles",
      entityId: newUserId,
      details: { role: data.role, email },
    });

    return { id: newUserId, email, name, role: data.role };
  });

export const removeUserFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => parseInput(removeUserSchema, data))
  .handler(async ({ data, context }) => {
    if (data.userId === context.userId) {
      throw new Error("You cannot remove your own account.");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const caller = await requireOrgLeader(supabaseAdmin, context.userId);

    // Only people inside the caller's own organization can be removed. Anything
    // else gets the same "not found" so ids from other clients can't be probed.
    const { data: target, error: targetError } = await supabaseAdmin
      .from("user_roles")
      .select("organization_id, role")
      .eq("user_id", data.userId)
      .maybeSingle();
    if (targetError) throw new Error(targetError.message);
    if (!target || target.organization_id !== caller.organizationId) {
      throw new Error("That user was not found in your organization.");
    }

    // You can only remove people whose role you are allowed to manage.
    if (!canManageRole(caller.role, target.role as AppRole)) {
      throw new Error(`Your role can't remove a ${roleLabel(target.role as AppRole)} account.`);
    }

    // Removing a person deletes their whole login, so a platform admin who also
    // happens to sit in this organization must be protected from it.
    const { data: protectedAdmin, error: protectedError } = await supabaseAdmin
      .from("platform_admins")
      .select("user_id")
      .eq("user_id", data.userId)
      .maybeSingle();
    if (protectedError) throw new Error(protectedError.message);
    if (protectedAdmin)
      throw new Error("This account is a platform administrator and can't be removed from here.");

    await enforceRateLimit(supabaseAdmin, context.userId, "user_remove");

    // Remember who this was, for the audit trail, before the login disappears.
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("email")
      .eq("id", data.userId)
      .maybeSingle();

    // Deletes auth.users, cascading to profiles and user_roles. The per-
    // organization "last super admin" trigger still fires during the cascade.
    const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(data.userId);
    if (deleteError) throw new Error(deleteError.message);

    await recordAudit(supabaseAdmin, {
      userId: context.userId,
      organizationId: caller.organizationId,
      action: "user.remove",
      entity: "user_roles",
      entityId: data.userId,
      details: { role: target.role, email: profile?.email ?? null },
    });

    return { id: data.userId };
  });

/**
 * Called after someone has chosen their own password, to clear the "must change
 * your password" flag an administrator's temporary password set. The flag lives
 * in app_metadata, which only the server can write.
 */
export const completePasswordChangeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.auth.admin.updateUserById(context.userId, {
      app_metadata: { must_change_password: false },
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/**
 * Onboard a new client: organization + default department + first Super Admin.
 * All-or-nothing — if any step fails, everything created so far is removed so
 * a failed attempt can simply be retried.
 */
export const createOrganizationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => parseInput(createOrganizationSchema, data))
  .handler(async ({ data, context }) => {
    const name = data.name;
    const adminEmail = data.adminEmail;
    const adminName = data.adminName || adminEmail.split("@")[0];
    const problem = passwordProblem(data.adminPassword, adminEmail);
    if (problem) throw new Error(problem);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await requirePlatformOwner(supabaseAdmin, context.userId);
    await enforceRateLimit(supabaseAdmin, context.userId, "org_create");

    const { data: org, error: orgError } = await supabaseAdmin
      .from("organizations")
      .insert({
        name,
        contact_name: clean(data.contactName),
        contact_email: clean(data.contactEmail),
        contact_phone: clean(data.contactPhone),
        subscription_ends_on: clean(data.subscriptionEndsOn),
      })
      .select("id")
      .single();
    if (orgError) {
      throw new Error(
        orgError.code === "23505" ? "A client with that name already exists." : orgError.message,
      );
    }

    let adminUserId: string | null = null;
    try {
      const { error: deptError } = await supabaseAdmin
        .from("departments")
        .insert({ name: "General", organization_id: org.id });
      if (deptError) throw new Error(deptError.message);

      const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
        email: adminEmail,
        password: data.adminPassword,
        email_confirm: true,
        user_metadata: { name: adminName },
        app_metadata: { must_change_password: true },
      });
      if (createError) throw new Error(createError.message);
      adminUserId = created.user?.id ?? null;
      if (!adminUserId) throw new Error("Could not create the first administrator.");

      const { error: roleError } = await supabaseAdmin.from("user_roles").insert({
        user_id: adminUserId,
        role: "super_admin",
        department_id: null,
        organization_id: org.id,
      });
      if (roleError) throw new Error(roleError.message);

      await recordAudit(supabaseAdmin, {
        userId: context.userId,
        organizationId: org.id,
        action: "organization.create",
        entity: "organizations",
        entityId: org.id,
        details: { name },
      });

      return { id: org.id, name, adminEmail };
    } catch (error) {
      // Roll back everything this attempt created.
      if (adminUserId) await supabaseAdmin.auth.admin.deleteUser(adminUserId);
      await supabaseAdmin.from("departments").delete().eq("organization_id", org.id);
      // A failed set-up must not leave a "client joined" entry in the platform activity feed.
      await supabaseAdmin.from("platform_events").delete().eq("organization_id", org.id);
      await supabaseAdmin.from("audit_log").delete().eq("organization_id", org.id);
      await supabaseAdmin.from("organizations").delete().eq("id", org.id);
      throw error;
    }
  });

// ---------------------------------------------------------------------------
// The KAYA team (platform staff). Owner only.
// ---------------------------------------------------------------------------

export type PlatformTeamMember = {
  userId: string;
  name: string;
  email: string;
  role: "owner" | "staff";
  addedAt: string;
  lastSignInAt: string | null;
};

/** Everyone on the KAYA team, owner first. */
export const listPlatformTeamFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PlatformTeamMember[]> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await requirePlatformOwner(supabaseAdmin, context.userId);

    const { data: rows, error } = await supabaseAdmin
      .from("platform_admins")
      .select("user_id, role, created_at");
    if (error) throw new Error(isMissingColumnError(error) ? TEAM_NEEDS_MIGRATION : error.message);

    const ids = (rows ?? []).map((r) => r.user_id);
    const { data: profiles, error: profileError } = await supabaseAdmin
      .from("profiles")
      .select("id, name, email")
      .in("id", ids);
    if (profileError) throw new Error(profileError.message);
    const profileById = new Map((profiles ?? []).map((p) => [p.id, p]));

    const members = await Promise.all(
      (rows ?? []).map(async (row): Promise<PlatformTeamMember> => {
        const profile = profileById.get(row.user_id);
        const { data: auth } = await supabaseAdmin.auth.admin.getUserById(row.user_id);
        return {
          userId: row.user_id,
          name: profile?.name ?? "",
          email: profile?.email ?? auth.user?.email ?? "",
          role: row.role,
          addedAt: row.created_at,
          lastSignInAt: auth.user?.last_sign_in_at ?? null,
        };
      }),
    );
    return members.sort((a, b) =>
      a.role === b.role ? a.addedAt.localeCompare(b.addedAt) : a.role === "owner" ? -1 : 1,
    );
  });

/**
 * Give a new person a KAYA staff login (read-only view of every client).
 * Always creates a brand-new account: an email that already has an account is
 * refused, so a client's user can never be quietly turned into KAYA staff.
 */
export const addPlatformStaffFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => parseInput(addPlatformStaffSchema, data))
  .handler(async ({ data, context }) => {
    const problem = passwordProblem(data.password, data.email);
    if (problem) throw new Error(problem);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await requirePlatformOwner(supabaseAdmin, context.userId);
    await enforceRateLimit(supabaseAdmin, context.userId, "team_add");

    const name = data.name || data.email.split("@")[0];
    const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
      email: data.email,
      password: data.password,
      email_confirm: true,
      user_metadata: { name },
      app_metadata: { must_change_password: true },
    });
    if (createError) {
      const exists = /already|registered|exists/i.test(createError.message);
      throw new Error(
        exists
          ? "That email already has an account. Use a different email for a KAYA staff login."
          : createError.message,
      );
    }
    const userId = created.user?.id;
    if (!userId) throw new Error("Could not create the staff account.");

    const { error: teamError } = await supabaseAdmin
      .from("platform_admins")
      .insert({ user_id: userId, role: "staff" });
    if (teamError) {
      await supabaseAdmin.auth.admin.deleteUser(userId);
      throw new Error(isMissingColumnError(teamError) ? TEAM_NEEDS_MIGRATION : teamError.message);
    }
    return { userId, email: data.email, name };
  });

/** Remove a KAYA staff member. The owner can't be removed here, and nobody can remove themselves. */
export const removePlatformStaffFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => parseInput(removePlatformStaffSchema, data))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await requirePlatformOwner(supabaseAdmin, context.userId);
    if (data.userId === context.userId) throw new Error("You can't remove yourself.");

    const { data: target, error: targetError } = await supabaseAdmin
      .from("platform_admins")
      .select("role")
      .eq("user_id", data.userId)
      .maybeSingle();
    if (targetError) throw new Error(targetError.message);
    if (!target) throw new Error("That person isn't on the KAYA team.");
    if (target.role === "owner") throw new Error("The platform owner can't be removed.");

    await enforceRateLimit(supabaseAdmin, context.userId, "team_remove");

    // Take them off the team first (the database logs this in the activity feed).
    const { error: removeError } = await supabaseAdmin
      .from("platform_admins")
      .delete()
      .eq("user_id", data.userId);
    if (removeError) throw new Error(removeError.message);

    // A login that existed only for KAYA work is deleted. If the same account also
    // belongs to a client, it is left alone.
    const { data: clientRole, error: roleError } = await supabaseAdmin
      .from("user_roles")
      .select("user_id")
      .eq("user_id", data.userId)
      .maybeSingle();
    if (roleError) throw new Error(roleError.message);
    if (!clientRole) {
      const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(data.userId);
      if (deleteError) throw new Error(deleteError.message);
    }
    return { ok: true, accountDeleted: !clientRole };
  });
