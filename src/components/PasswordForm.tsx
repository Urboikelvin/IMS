import { useState } from "react";
import { toast } from "sonner";
import { Field, SubmitButton, TextInput } from "@/components/inventory-ui";
import { MIN_PASSWORD_LENGTH, passwordProblem } from "@/lib/roles";

/** New password + confirmation, with the same rules the server enforces. */
export function PasswordForm({
  email,
  submitLabel,
  busyLabel = "Saving…",
  onSubmit,
}: {
  email?: string | undefined;
  submitLabel: string;
  busyLabel?: string;
  onSubmit: (password: string) => Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const problem = passwordProblem(password, email);
    if (problem) return void toast.error(problem);
    if (password !== confirmation) return void toast.error("The two passwords don't match.");

    setBusy(true);
    try {
      await onSubmit(password);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update the password.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field label="New password">
        <TextInput
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          minLength={MIN_PASSWORD_LENGTH}
          required
        />
      </Field>
      <Field label="Confirm new password">
        <TextInput
          type="password"
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
          autoComplete="new-password"
          required
        />
      </Field>
      <p className="-mt-1 text-xs text-muted-foreground">
        At least {MIN_PASSWORD_LENGTH} characters. A few random words is a good choice.
      </p>
      <SubmitButton disabled={busy}>{busy ? busyLabel : submitLabel}</SubmitButton>
    </form>
  );
}
