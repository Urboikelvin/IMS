import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, useRef, type ReactNode } from "react";
import { Toaster } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";

import appCss from "../styles.css?url";
import { isMissingConfigError } from "../lib/config-error";
import { reportError } from "../lib/error-reporting";
import { APP_NAME } from "@/lib/brand";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  const notConfigured = isMissingConfigError(error);
  useEffect(() => {
    if (!notConfigured) reportError(error, { boundary: "tanstack_root_error_component" });
  }, [error, notConfigured]);

  if (notConfigured) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <div className="max-w-lg text-left">
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            {APP_NAME} isn't connected to a database yet
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            The app can't find its Supabase settings. This is a setup step, not a bug:
          </p>
          <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm text-foreground">
            <li>
              In the project folder, copy <code className="font-mono">.env.example</code> to a new
              file named <code className="font-mono">.env</code>.
            </li>
            <li>
              Fill in <code className="font-mono">VITE_SUPABASE_URL</code> and{" "}
              <code className="font-mono">VITE_SUPABASE_PUBLISHABLE_KEY</code> (and the matching{" "}
              <code className="font-mono">SUPABASE_URL</code> /{" "}
              <code className="font-mono">SUPABASE_PUBLISHABLE_KEY</code>) from your Supabase
              project: Project Settings → API.
            </li>
            <li>
              For adding users and clients, also set{" "}
              <code className="font-mono">SUPABASE_SERVICE_ROLE_KEY</code> (server only).
            </li>
            <li>
              Stop the app and start it again (<code className="font-mono">npm run dev</code>).
              Changes to <code className="font-mono">.env</code> are only read at start-up.
            </li>
          </ol>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        {import.meta.env.DEV ? (
          <pre className="mt-4 max-h-48 overflow-auto rounded-md bg-secondary p-3 text-left text-xs text-foreground">
            {error instanceof Error ? error.message : String(error)}
          </pre>
        ) : null}
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: APP_NAME },
      { name: "description", content: "Stock control and daily issuance for your operations." },
      { property: "og:title", content: APP_NAME },
      {
        property: "og:description",
        content: "Stock control and daily issuance for your operations.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Public+Sans:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap",
      },
      { rel: "icon", href: "/favicon.ico", type: "image/x-icon" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();

  // Who the cached screens belong to. Clinics share computers, so one person's
  // cached data must never be shown to the next person to sign in.
  const cachedFor = useRef<string | null>(null);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION") {
        cachedFor.current = session?.user.id ?? null;
        return;
      }
      if (event === "SIGNED_OUT") {
        // Covers the Sign Out button, an expired session and a sign-out in another tab.
        cachedFor.current = null;
        queryClient.clear();
        router.invalidate();
        return;
      }
      if (event !== "SIGNED_IN" && event !== "USER_UPDATED") return;

      const userId = session?.user.id ?? null;
      if (event === "SIGNED_IN" && cachedFor.current && userId !== cachedFor.current)
        queryClient.clear();
      if (userId) cachedFor.current = userId;
      router.invalidate();
      queryClient.invalidateQueries();
    });
    return () => data.subscription.unsubscribe();
  }, [router, queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <Outlet />
      <Toaster />
    </QueryClientProvider>
  );
}
