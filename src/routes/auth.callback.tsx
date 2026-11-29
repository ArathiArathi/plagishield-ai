/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ShieldCheck, Loader2, AlertCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { secureUserCache } from "@/lib/cache/secure-cache";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/auth/callback")({
  head: () => ({
    meta: [
      { title: "Authenticating — PlagiShield AI" },
      { name: "description", content: "Completing authentication..." },
    ],
  }),
  component: AuthCallbackPage,
});

// Keep one PKCE exchange promise across React StrictMode's development remount.
let inFlightCodeExchange: Promise<{ success: boolean; error?: string }> | null = null;
let lastProcessedCode: string | null = null;

export function AuthCallbackPage() {
  const navigate = useNavigate();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [providerError, setProviderError] = useState(false);

  useEffect(() => {
    let active = true;

    const clearAuthResponseFromUrl = () => {
      if (typeof window === "undefined") return;
      window.history.replaceState({}, document.title, window.location.pathname);
    };

    const completeSignIn = (message: string) => {
      if (!active) return;
      clearAuthResponseFromUrl();
      secureUserCache.clearAll();
      toast.success(message);
      navigate({ to: "/dashboard", replace: true });
    };

    const showError = (message: string) => {
      if (!active) return;
      const normalized = message.toLowerCase();
      if (
        normalized.includes("unsupported provider") ||
        normalized.includes("provider is not enabled") ||
        normalized.includes("provider is disabled")
      ) {
        setProviderError(true);
        setErrorMsg(
          "Google sign-in is not enabled in the Supabase project. Enable Google under Authentication → Providers and configure the OAuth credentials and redirect URLs. Email and password sign-in can still be used.",
        );
        return;
      }
      setErrorMsg(message);
      toast.error(message);
    };

    const handleAuth = async () => {
      try {
        const url = new URL(window.location.href);
        const hashParams = new URLSearchParams(url.hash.replace(/^#/, ""));
        const providerErrorCode =
          url.searchParams.get("error") ||
          url.searchParams.get("error_code") ||
          hashParams.get("error") ||
          hashParams.get("error_code");
        const providerErrorDescription =
          url.searchParams.get("error_description") ||
          url.searchParams.get("message") ||
          hashParams.get("error_description") ||
          hashParams.get("message");

        if (providerErrorCode) {
          showError(providerErrorDescription || providerErrorCode);
          return;
        }

        // Support legacy implicit-flow callbacks as well as the recommended PKCE flow.
        const accessToken = hashParams.get("access_token");
        const refreshToken = hashParams.get("refresh_token");
        if (accessToken && refreshToken) {
          const { data, error } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          if (error) throw error;
          if (!data.session) throw new Error("Supabase did not establish a session.");
          completeSignIn("Signed in successfully");
          return;
        }

        const code = url.searchParams.get("code");
        if (code) {
          if (lastProcessedCode !== code) {
            lastProcessedCode = code;
            inFlightCodeExchange = (async () => {
              try {
                const { data, error } = await supabase.auth.exchangeCodeForSession(code);
                if (error) return { success: false, error: error.message };
                if (!data.session) {
                  const { data: current } = await supabase.auth.getSession();
                  if (!current.session) {
                    return {
                      success: false,
                      error: "The authorization code was exchanged but no session was created.",
                    };
                  }
                }
                return { success: true };
              } catch (error) {
                return {
                  success: false,
                  error: error instanceof Error ? error.message : "Authentication code exchange failed.",
                };
              }
            })();
          }

          const result = inFlightCodeExchange
            ? await inFlightCodeExchange
            : { success: false, error: "Authentication exchange was not started." };
          if (!active) return;

          if (result.success) {
            completeSignIn("Your account has been verified and you are signed in.");
            return;
          }

          // Supabase may have stored the session even if a duplicate StrictMode
          // exchange reported that the one-time authorization code was consumed.
          const { data: current, error: sessionError } = await supabase.auth.getSession();
          if (sessionError) throw sessionError;
          if (current.session) {
            completeSignIn("Signed in successfully");
            return;
          }

          const message = result.error || "Authentication code exchange failed.";
          const lower = message.toLowerCase();
          showError(
            lower.includes("code already consumed") ||
              lower.includes("code verifier") ||
              lower.includes("validation_failed") ||
              lower.includes("expired")
              ? "This sign-in or verification link has expired or has already been used. Please request a new link and try again."
              : message,
          );
          return;
        }

        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (data.session) {
          completeSignIn("Signed in successfully");
          return;
        }

        showError("No authorization code or active session was found. Please sign in again.");
      } catch (error) {
        console.error("[OAuth Callback] Error completing authentication:", error);
        showError(error instanceof Error ? error.message : "Authentication failed.");
      }
    };

    void handleAuth();
    return () => {
      active = false;
    };
  }, [navigate]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 text-center shadow-2xl">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <ShieldCheck className="h-7 w-7" strokeWidth={2.4} />
        </div>

        {errorMsg ? (
          <div className="space-y-4 text-left">
            <div className="flex items-center gap-3 text-destructive">
              <AlertCircle className="h-5 w-5 shrink-0" />
              <h1 className="text-base font-semibold">Authentication Notice</h1>
            </div>

            <p className="text-xs text-muted-foreground leading-relaxed">{errorMsg}</p>

            {providerError && (
              <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-200/90 space-y-2">
                <p className="font-medium text-amber-300">How to enable Google in Supabase:</p>
                <ol className="list-decimal list-inside space-y-1 text-muted-foreground">
                  <li>Open your Supabase Project Dashboard</li>
                  <li>
                    Navigate to <strong>Authentication</strong> → <strong>Providers</strong>
                  </li>
                  <li>
                    Toggle <strong>Google</strong> to enabled and input your Google OAuth
                    credentials
                  </li>
                </ol>
              </div>
            )}

            <div className="pt-2 flex flex-col gap-2">
              <Button
                className="w-full"
                variant="default"
                onClick={() => navigate({ to: "/login", replace: true })}
              >
                Back to Sign In
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <h1 className="text-lg font-semibold text-foreground">Completing authentication</h1>
            <p className="text-xs text-muted-foreground">
              Verifying your credentials and establishing a secure session...
            </p>
            <div className="pt-4 flex justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
