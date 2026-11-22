import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { AppShell } from "@/components/AppShell";
import { MustChangePassword } from "@/components/MustChangePassword";
import { PendingAccess } from "@/components/PendingAccess";
import { SuspendedAccess } from "@/components/SuspendedAccess";
import { useRole } from "@/hooks/use-session";

export function RequireAuth({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [state, setState] = useState<"loading" | "ok">("loading");
  // An administrator's temporary password carries a flag the person must clear
  // by choosing their own (stored in app_metadata, which only the server writes).
  const [mustChange, setMustChange] = useState(false);
  const [accountEmail, setAccountEmail] = useState<string | undefined>(undefined);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      if (data.session) {
        setMustChange(data.session.user.app_metadata?.["must_change_password"] === true);
        setAccountEmail(data.session.user.email ?? undefined);
        setState("ok");
      } else navigate({ to: "/auth", replace: true });
    });
    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) setMustChange(session.user.app_metadata?.["must_change_password"] === true);
    });
    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, [navigate]);

  const { isPending, isSuspended, isPlatformAdmin, role, isLoading } = useRole();

  // A platform admin with no organization role has nothing to see outside the
  // clients console, so send them straight there.
  const platformOnly = isPlatformAdmin && role === null;
  const onPlatformPath =
    typeof window !== "undefined" && window.location.pathname.startsWith("/platform");

  useEffect(() => {
    if (state === "ok" && !isLoading && platformOnly && !onPlatformPath) {
      navigate({ to: "/platform", replace: true });
    }
  }, [state, isLoading, platformOnly, onPlatformPath, navigate]);

  if (state === "loading" || isLoading || (platformOnly && !onPlatformPath)) {
    return (
      <div className="grid min-h-screen place-items-center bg-background">
        <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          Loading…
        </p>
      </div>
    );
  }

  if (mustChange)
    return <MustChangePassword email={accountEmail} onDone={() => setMustChange(false)} />;

  // The platform owner is never locked out by a client's suspension.
  if (isSuspended && !isPlatformAdmin) return <SuspendedAccess />;
  if (isPending) return <PendingAccess />;

  return <AppShell>{children}</AppShell>;
}
