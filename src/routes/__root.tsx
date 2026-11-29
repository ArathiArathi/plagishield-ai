import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
  Navigate,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { AppTopbar } from "@/components/layout/AppTopbar";
import { Toaster } from "@/components/ui/sonner";
import { useAuth } from "@/hooks/use-auth";
import { WorkspaceRealtimeSync } from "@/hooks/use-workspace-data";
import { supabase } from "@/integrations/supabase/client";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-lg rounded-xl border border-border bg-card p-8 text-center shadow-sm">
        <span className="inline-flex items-center rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
          404 · Page Not Found
        </span>
        <h1 className="mt-4 text-3xl font-bold tracking-tight text-foreground">
          We couldn&apos;t find that page
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          The route or document link you opened doesn&apos;t exist or may have been updated.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2.5">
          <Link
            to="/dashboard"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go to Dashboard
          </Link>
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go Home
          </Link>
        </div>
        <div className="mt-6 border-t border-border pt-4 text-xs text-muted-foreground flex flex-wrap justify-center gap-4">
          <Link to="/analysis" search={{ doc: undefined }} className="hover:text-foreground hover:underline">
            Analysis
          </Link>
          <Link to="/reports" search={{ doc: undefined }} className="hover:text-foreground hover:underline">
            Reports
          </Link>
          <Link to="/humanizer" className="hover:text-foreground hover:underline">
            AI Humanizer
          </Link>
          <Link to="/references" className="hover:text-foreground hover:underline">
            Reference Finder
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  const isChunkError =
    error instanceof Error &&
    /dynamically imported module|ChunkLoadError|Loading chunk|ERR_ABORTED/i.test(error.message);

  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-8 text-center shadow-sm">
        <span className="inline-flex items-center rounded-full bg-destructive/10 px-3 py-1 text-xs font-semibold text-destructive">
          {isChunkError ? "App Update Available" : "Unexpected Error"}
        </span>
        <h1 className="mt-4 text-xl font-semibold text-foreground">
          {isChunkError ? "New version deployed" : "This page didn't load"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {isChunkError
            ? "A newer version of PlagiShield AI is live. Reload to fetch the latest assets."
            : "Something went wrong on our end. You can retry or return to the dashboard."}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              if (isChunkError && typeof window !== "undefined") {
                window.location.reload();
                return;
              }
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            {isChunkError ? "Reload Latest Version" : "Try again"}
          </button>
          <a
            href="/dashboard"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground hover:bg-accent"
          >
            Dashboard
          </a>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground hover:bg-accent"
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
      { title: "PlagiShield AI — Plagiarism & AI Detection Platform" },
      {
        name: "description",
        content:
          "Enterprise plagiarism intelligence and content authenticity for students, researchers, and institutions.",
      },
      { name: "theme-color", content: "#0B132B" },
    ],
    links: [
      { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
      { rel: "alternate icon", href: "/favicon.ico" },
      { rel: "apple-touch-icon", href: "/logo-icon.svg" },
      { rel: "manifest", href: "/manifest.json" },
      { rel: "stylesheet", href: appCss },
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
  const { queryClient: ctxClient } = Route.useRouteContext();
  const router = useRouter();
  const pathname = useRouterState({ select: (r) => r.location.pathname });
  const { isAuthenticated, loading } = useAuth();

  // All non-auth application pages share the authenticated shell. The public
  // allow-list stays explicit so future routes do not accidentally bypass auth.
  const isPublicRoute = [
    "/",
    "/login",
    "/register",
    "/forgot-password",
    "/reset-password",
    "/verify-email",
  ].some((route) => pathname === route || pathname.startsWith(`${route}/`)) ||
    pathname.startsWith("/auth/");

  useEffect(() => {
    const onPreloadError = () => {
      try {
        const key = "plagishield_chunk_reload";
        if (!sessionStorage.getItem(key)) {
          sessionStorage.setItem(key, "1");
          window.location.reload();
        }
      } catch {
        window.location.reload();
      }
    };
    window.addEventListener("vite:preloadError", onPreloadError);

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        ctxClient.clear();
      } else {
        ctxClient.invalidateQueries();
      }
      router.invalidate();
    });
    return () => {
      window.removeEventListener("vite:preloadError", onPreloadError);
      subscription.unsubscribe();
    };
  }, [router, ctxClient]);

  return (
    <QueryClientProvider client={ctxClient}>
      {isPublicRoute ? (
        <Outlet />
      ) : loading ? (
        <div className="flex min-h-screen items-center justify-center bg-background">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </div>
      ) : !isAuthenticated ? (
        <Navigate to="/" />
      ) : (
        <>
          <WorkspaceRealtimeSync />
          <SidebarProvider>
            <div className="flex min-h-screen w-full bg-background">
              <AppSidebar />
              <div className="flex flex-1 flex-col min-w-0">
                <AppTopbar />
                <main className="flex-1 p-4 md:p-6 lg:p-8">
                  <Outlet />
                </main>
              </div>
            </div>
          </SidebarProvider>
        </>
      )}
      <Toaster />
    </QueryClientProvider>
  );
}
