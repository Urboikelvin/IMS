import { useState } from "react";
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
  BILLING_CYCLES,
  CYCLE_LABEL,
  CYCLE_PER,
  parseCycleAmount,
  parseFee,
  type BillingCycle,
} from "@/lib/platform";
import { MIN_PASSWORD_LENGTH, passwordProblem } from "@/lib/roles";
import type { PlatformData } from "./usePlatformData";

const empty = {
  name: "",
  contactName: "",
  contactEmail: "",
  contactPhone: "",
  subscriptionEndsOn: "",
  planName: "",
  monthlyFee: "",
  billingCycle: "monthly" as BillingCycle,
  cycleAmount: "",
  adminName: "",
  adminEmail: "",
  adminPassword: "",
};

export function NewClientSheet({
  data,
  open,
  onOpenChange,
}: {
  data: PlatformData;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [form, setForm] = useState(empty);
  const set = (key: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [key]: e.target.value });

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!form.name.trim()) return void toast.error("Client name is required.");
    if (!form.adminEmail.trim()) return void toast.error("Enter the first administrator's email.");
    const passwordIssue = passwordProblem(form.adminPassword, form.adminEmail);
    if (passwordIssue) return void toast.error(passwordIssue);
    const fee = parseFee(form.monthlyFee);
    if (fee === null) return void toast.error("The monthly rate must be a number, or left blank.");
    const agreed = parseCycleAmount(form.cycleAmount);
    if (!agreed.ok)
      return void toast.error("The agreed price must be a number above zero, or left blank.");

    data.createClient.mutate(
      { ...form, monthlyFee: fee, cycleAmount: agreed.value, billingNotes: "" },
      {
        onSuccess: () => {
          setForm(empty);
          onOpenChange(false);
        },
      },
    );
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 sm:max-w-lg">
        <SheetHeader className="border-b border-border p-6">
          <SheetTitle>New client</SheetTitle>
          <SheetDescription>
            Set up a centre and its first administrator. They add their own departments and staff.
          </SheetDescription>
        </SheetHeader>

        <form onSubmit={submit} className="flex flex-col gap-5 p-6">
          <Field label="Client name">
            <TextInput
              value={form.name}
              onChange={set("name")}
              placeholder="Greenfield Diagnostics"
              autoFocus
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Contact person">
              <TextInput
                value={form.contactName}
                onChange={set("contactName")}
                placeholder="Optional"
              />
            </Field>
            <Field label="Contact phone">
              <TextInput
                value={form.contactPhone}
                onChange={set("contactPhone")}
                placeholder="Optional"
              />
            </Field>
          </div>
          <Field label="Contact email">
            <TextInput
              type="email"
              value={form.contactEmail}
              onChange={set("contactEmail")}
              placeholder="Optional"
            />
          </Field>

          <fieldset className="flex flex-col gap-4 border-t border-border pt-5">
            <legend className="mb-1 text-sm font-bold">Subscription</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Plan name">
                <TextInput
                  value={form.planName}
                  onChange={set("planName")}
                  placeholder="e.g. Standard"
                />
              </Field>
              <Field label="Standard monthly rate (₦)">
                <TextInput
                  value={form.monthlyFee}
                  onChange={set("monthlyFee")}
                  inputMode="decimal"
                  placeholder="150000"
                />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Billing cycle">
                <select
                  value={form.billingCycle}
                  onChange={(e) =>
                    setForm({ ...form, billingCycle: e.target.value as BillingCycle })
                  }
                  className="h-11 w-full rounded-lg border border-border bg-secondary px-3 text-sm outline-none focus:border-accent"
                >
                  {BILLING_CYCLES.map((cycle) => (
                    <option key={cycle} value={cycle}>
                      {CYCLE_LABEL[cycle]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={`Agreed price ${CYCLE_PER[form.billingCycle]} (₦, optional)`}>
                <TextInput
                  value={form.cycleAmount}
                  onChange={set("cycleAmount")}
                  inputMode="decimal"
                  placeholder="Leave blank to use rate × months"
                />
              </Field>
            </div>
            <p className="-mt-2 text-xs text-muted-foreground">
              How often they normally pay. The agreed price is for one full cycle (for example a
              discounted annual fee) and is what you're prompted to collect when recording a
              payment.
            </p>
            <Field label="Subscription ends on">
              <TextInput
                type="date"
                value={form.subscriptionEndsOn}
                onChange={set("subscriptionEndsOn")}
              />
            </Field>
            <p className="-mt-2 text-xs text-muted-foreground">
              Recording a payment later moves this date forward for you. Leave it blank to set it
              with the first payment.
            </p>
          </fieldset>

          <fieldset className="flex flex-col gap-4 border-t border-border pt-5">
            <legend className="mb-1 text-sm font-bold">First administrator</legend>
            <p className="-mt-2 text-xs text-muted-foreground">
              Becomes the Super Admin of this client.
            </p>
            <Field label="Full name">
              <TextInput
                value={form.adminName}
                onChange={set("adminName")}
                placeholder="Jane Doe"
              />
            </Field>
            <Field label="Email">
              <TextInput
                type="email"
                value={form.adminEmail}
                onChange={set("adminEmail")}
                autoComplete="off"
              />
            </Field>
            <Field label="Temporary password">
              <TextInput
                type="password"
                value={form.adminPassword}
                onChange={set("adminPassword")}
                minLength={MIN_PASSWORD_LENGTH}
                autoComplete="new-password"
              />
            </Field>
            <p className="-mt-2 text-xs text-muted-foreground">
              At least {MIN_PASSWORD_LENGTH} characters. They'll be asked to choose their own
              password the first time they sign in.
            </p>
          </fieldset>

          <button
            type="submit"
            disabled={data.createClient.isPending}
            className="h-12 rounded-xl bg-primary font-semibold text-primary-foreground transition-opacity disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {data.createClient.isPending ? "Creating…" : "Create client"}
          </button>
        </form>
      </SheetContent>
    </Sheet>
  );
}
