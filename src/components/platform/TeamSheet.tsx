import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Field, TextInput } from "@/components/inventory-ui";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  addPlatformStaffFn,
  listPlatformTeamFn,
  removePlatformStaffFn,
} from "@/integrations/supabase/user-admin";
import { errorMessage } from "@/lib/inventory";
import { formatDay, relativeTime } from "@/lib/platform";
import { MIN_PASSWORD_LENGTH, passwordProblem } from "@/lib/roles";
import { StatusPill } from "./ui";

const empty = { name: "", email: "", password: "" };

/**
 * The KAYA team: the people who can sign in to the platform area and see every
 * client. Owner only. Staff can look at clients but cannot change anything, and
 * nobody on the team can see a client's stock records.
 */
export function TeamSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState(empty);
  const set = (key: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [key]: e.target.value });

  const team = useQuery({
    queryKey: ["platform-team"],
    enabled: open,
    queryFn: () => listPlatformTeamFn(),
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["platform-team"] });
    void queryClient.invalidateQueries({ queryKey: ["platform-events"] });
  };

  const add = useMutation({
    mutationFn: () =>
      addPlatformStaffFn({
        data: { name: form.name, email: form.email, password: form.password },
      }),
    onSuccess: (created) => {
      toast.success(`${created.email} can now sign in as KAYA staff.`);
      setForm(empty);
      refresh();
    },
    onError: (error) => toast.error(errorMessage(error, "Could not add that person.")),
  });

  const remove = useMutation({
    mutationFn: (userId: string) => removePlatformStaffFn({ data: { userId } }),
    onSuccess: () => {
      toast.success("Removed from the KAYA team.");
      refresh();
    },
    onError: (error) => toast.error(errorMessage(error, "Could not remove that person.")),
  });

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!form.email.trim()) return void toast.error("Enter their email address.");
    const issue = passwordProblem(form.password, form.email);
    if (issue) return void toast.error(issue);
    add.mutate();
  }

  function removeMember(userId: string, label: string) {
    if (
      confirm(
        `Remove ${label} from the KAYA team? They lose access to the platform area immediately.`,
      )
    ) {
      remove.mutate(userId);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 sm:max-w-xl">
        <SheetHeader className="border-b border-border p-6 pr-14">
          <SheetTitle className="text-xl font-bold">KAYA team</SheetTitle>
          <SheetDescription>
            People who can sign in here and see every client's usage, billing and activity. Staff
            can look but not change anything. Nobody here can see a client's stock records.
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-col gap-8 p-6">
          <section aria-label="Current team">
            {team.isLoading ? (
              <p className="text-sm text-muted-foreground">Loading…</p>
            ) : team.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {errorMessage(team.error, "Could not load the team.")}
              </p>
            ) : (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {(team.data ?? []).map((member) => {
                  const label = member.name || member.email;
                  return (
                    <li
                      key={member.userId}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                          {label}
                          <StatusPill tone={member.role === "owner" ? "ok" : "muted"}>
                            {member.role === "owner" ? "Owner" : "Staff"}
                          </StatusPill>
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {member.email} · added {formatDay(member.addedAt)} ·{" "}
                          {member.lastSignInAt
                            ? `last signed in ${relativeTime(member.lastSignInAt)}`
                            : "never signed in"}
                        </p>
                      </div>
                      {member.role === "staff" ? (
                        <button
                          type="button"
                          onClick={() => removeMember(member.userId, label)}
                          disabled={remove.isPending}
                          className="rounded-lg px-3 py-1.5 text-xs font-semibold text-destructive hover:bg-danger-surface disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          Remove
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <form onSubmit={submit} className="flex flex-col gap-4 border-t border-border pt-6">
            <h3 className="text-sm font-bold">Add KAYA staff</h3>
            <Field label="Full name">
              <TextInput value={form.name} onChange={set("name")} placeholder="Jane Doe" />
            </Field>
            <Field label="Email">
              <TextInput
                type="email"
                value={form.email}
                onChange={set("email")}
                autoComplete="off"
              />
            </Field>
            <Field label="Temporary password">
              <TextInput
                type="password"
                value={form.password}
                onChange={set("password")}
                minLength={MIN_PASSWORD_LENGTH}
                autoComplete="new-password"
              />
            </Field>
            <p className="-mt-2 text-xs text-muted-foreground">
              At least {MIN_PASSWORD_LENGTH} characters. They choose their own password the first
              time they sign in at the usual sign-in page. This must be a new email: an address that
              already has an account (for example a client's user) is refused.
            </p>
            <button
              type="submit"
              disabled={add.isPending}
              className="h-12 rounded-xl bg-primary font-semibold text-primary-foreground transition-opacity disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {add.isPending ? "Adding…" : "Add to KAYA team"}
            </button>
          </form>
        </div>
      </SheetContent>
    </Sheet>
  );
}
