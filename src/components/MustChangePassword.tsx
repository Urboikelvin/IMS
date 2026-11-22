import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PasswordForm } from "@/components/PasswordForm";
import { supabase } from "@/integrations/supabase/client";
import { setOwnPassword } from "@/lib/account";
import { APP_NAME } from "@/lib/brand";

/** Shown instead of the app when an administrator created the account with a temporary password. */
export function MustChangePassword({
  email,
  onDone,
}: {
  email?: string | undefined;
  onDone: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  return (
    <div className="grid min-h-screen place-items-center bg-background px-4">
      <div className="w-full max-w-sm rounded-xl border border-border bg-surface p-8">
        <div className="mb-4 grid size-10 place-items-center rounded-lg bg-primary font-bold text-primary-foreground">
          {APP_NAME.charAt(0).toUpperCase()}
        </div>
        <h1 className="text-lg font-bold tracking-tight">Choose your own password</h1>
        <p className="mt-2 mb-6 text-sm text-muted-foreground">
          You signed in with a temporary password. Choose one only you know before you continue.
        </p>
        <PasswordForm
          email={email}
          submitLabel="Save and continue"
          onSubmit={async (password) => {
            await setOwnPassword(password);
            toast.success("Password updated.");
            onDone();
          }}
        />
        <button
          onClick={signOut}
          className="mt-5 w-full text-center text-xs font-semibold text-muted-foreground hover:text-foreground"
        >
          Sign out instead
        </button>
      </div>
    </div>
  );
}
