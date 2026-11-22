import { useEffect, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Field, SubmitButton, TextInput } from "@/components/inventory-ui";
import { PasswordForm } from "@/components/PasswordForm";
import { setOwnPassword } from "@/lib/account";
import { APP_NAME, APP_TAGLINE } from "@/lib/brand";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: `Sign In • ${APP_NAME}` },
      {
        name: "description",
        content: "Secure staff sign in for the inventory and stock issuance system.",
      },
      { property: "og:title", content: `Sign In • ${APP_NAME}` },
      { property: "og:description", content: "Secure staff sign in for the inventory system." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AuthPage,
});

type Mode = "signin" | "forgot" | "recovery";

/** True when the page was opened from a "reset your password" email link. */
function openedFromResetLink() {
  if (typeof window === "undefined") return false;
  return (
    /type=recovery/.test(window.location.hash) ||
    new URLSearchParams(window.location.search).has("code")
  );
}

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  useEffect(() => {
    const fromResetLink = openedFromResetLink();

    // A link that has expired or was already used arrives with an error in the address.
    if (/error_code=otp_expired|error=access_denied/.test(window.location.hash)) {
      toast.error("That reset link has expired or was already used. Request a new one.");
      setMode("forgot");
    } else if (fromResetLink) {
      setMode("recovery");
    }

    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") setMode("recovery");
    });

    // Signed-in visitors go straight to the app, EXCEPT when they have just
    // clicked a reset link (that signs them in, and they still need to choose
    // a new password here).
    if (!fromResetLink) {
      supabase.auth.getSession().then(({ data: sessionData }) => {
        if (sessionData.session) navigate({ to: "/", replace: true });
      });
    }
    return () => data.subscription.unsubscribe();
  }, [navigate]);

  async function signIn(event: React.FormEvent) {
    event.preventDefault();
    if (!email.trim() || !password) {
      toast.error("Enter your email and password.");
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw error;
      navigate({ to: "/", replace: true });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  async function sendReset(event: React.FormEvent) {
    event.preventDefault();
    if (!email.trim()) {
      toast.error("Enter your email address.");
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/auth`,
      });
      // Show the same message whether or not the address has an account, so
      // this form can't be used to find out who is registered. Only a delivery
      // problem (e.g. too many requests) is worth telling the person about.
      if (error && /rate|limit|too many/i.test(error.message)) throw error;
      setResetSent(true);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Could not send the email. Try again in a few minutes.",
      );
    } finally {
      setBusy(false);
    }
  }

  function backToSignIn() {
    setMode("signin");
    setResetSent(false);
  }

  return (
    <main className="grid min-h-screen place-items-center bg-background px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8 flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-lg bg-primary text-lg font-bold text-primary-foreground">
            {APP_NAME.charAt(0).toUpperCase()}
          </div>
          <div>
            <p className="text-lg font-bold tracking-tight">{APP_NAME}</p>
            <p className="text-xs uppercase tracking-widest text-muted-foreground">{APP_TAGLINE}</p>
          </div>
        </div>

        <section className="panel p-6">
          {mode === "signin" ? (
            <>
              <h1 className="text-xl font-bold">Sign in</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                Use your work email to access the system.
              </p>

              <form onSubmit={signIn} className="mt-6 flex flex-col gap-4">
                <Field label="Email">
                  <TextInput
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    autoComplete="username"
                  />
                </Field>
                <Field label="Password">
                  <TextInput
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    autoComplete="current-password"
                  />
                </Field>
                <SubmitButton disabled={busy}>{busy ? "Please wait…" : "Sign In"}</SubmitButton>
              </form>

              <button
                type="button"
                onClick={() => setMode("forgot")}
                className="mt-4 w-full text-center text-sm font-semibold text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                Forgot your password?
              </button>
              <p className="mt-4 text-center text-xs text-muted-foreground">
                Accounts are created by your organization's administrator. Need access? Ask them to
                add you.
              </p>
            </>
          ) : null}

          {mode === "forgot" ? (
            <>
              <h1 className="text-xl font-bold">Reset your password</h1>
              {resetSent ? (
                <>
                  <p role="status" className="mt-3 rounded-lg bg-secondary px-4 py-3 text-sm">
                    If there's an account for <strong>{email.trim()}</strong>, we've sent a link to
                    reset the password. It may take a minute to arrive. Check your spam folder too.
                  </p>
                  <button
                    type="button"
                    onClick={backToSignIn}
                    className="mt-5 w-full text-center text-sm font-semibold text-accent"
                  >
                    Back to sign in
                  </button>
                </>
              ) : (
                <>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Enter your work email and we'll send you a link to choose a new password.
                  </p>
                  <form onSubmit={sendReset} className="mt-6 flex flex-col gap-4">
                    <Field label="Email">
                      <TextInput
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        required
                        autoComplete="username"
                      />
                    </Field>
                    <SubmitButton disabled={busy}>
                      {busy ? "Sending…" : "Send reset link"}
                    </SubmitButton>
                  </form>
                  <button
                    type="button"
                    onClick={backToSignIn}
                    className="mt-4 w-full text-center text-sm font-semibold text-muted-foreground"
                  >
                    Back to sign in
                  </button>
                </>
              )}
            </>
          ) : null}

          {mode === "recovery" ? (
            <>
              <h1 className="text-xl font-bold">Choose a new password</h1>
              <p className="mt-1 mb-6 text-sm text-muted-foreground">
                Pick a password only you know.
              </p>
              <PasswordForm
                submitLabel="Save password"
                onSubmit={async (newPassword) => {
                  try {
                    await setOwnPassword(newPassword);
                  } catch (error) {
                    // No session means the link was already used or has expired.
                    if (error instanceof Error && /session/i.test(error.message)) {
                      throw new Error(
                        "This reset link has expired or was already used. Request a new one.",
                      );
                    }
                    throw error;
                  }
                  toast.success("Password updated. You're signed in.");
                  navigate({ to: "/", replace: true });
                }}
              />
            </>
          ) : null}
        </section>
      </div>
    </main>
  );
}
