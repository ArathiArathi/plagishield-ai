import { useEffect, useSyncExternalStore } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { secureUserCache } from "@/lib/cache/secure-cache";

type AuthState = {
  session: Session | null;
  user: User | null;
  loading: boolean;
};

const serverSnapshot: AuthState = { session: null, user: null, loading: true };
let sharedState = serverSnapshot;
let isInitialized = false;

const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function initAuth() {
  if (isInitialized || typeof window === "undefined") return;
  isInitialized = true;

  supabase.auth
    .getSession()
    .then(({ data }) => {
      sharedState = {
        session: data.session,
        user: data.session?.user ?? null,
        loading: false,
      };
      notify();
    })
    .catch((err) => {
      console.error("[useAuth] Failed getting initial session:", err);
      sharedState = { ...sharedState, loading: false };
      notify();
    });

  supabase.auth.onAuthStateChange((event, session) => {
    sharedState = { session, user: session?.user ?? null, loading: false };

    if (event === "SIGNED_OUT") {
      secureUserCache.clearAll();
      try {
        sessionStorage.clear();
      } catch {
        // ignore
      }
    } else if (event === "SIGNED_IN") {
      // Purge stale cache from previous sessions when a new login occurs
      secureUserCache.clearAll();
    }

    notify();
  });
}

export function useAuth() {
  initAuth();
  const state = useSyncExternalStore(subscribe, () => sharedState, () => serverSnapshot);

  const signOut = async () => {
    secureUserCache.clearAll();
    try {
      sessionStorage.clear();
    } catch {
      // ignore
    }
    const res = await supabase.auth.signOut();
    sharedState = { session: null, user: null, loading: false };
    notify();
    return res;
  };

  return {
    session: state.session,
    user: state.user,
    loading: state.loading,
    isAuthenticated: !!state.session,
    signOut,
  };
}
