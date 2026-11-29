/* eslint-disable @typescript-eslint/no-explicit-any */
import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";

import { supabase as clientSupabase } from "./client";

export const requireSupabaseAuth = createMiddleware({ type: "function" })
  .client(async ({ next }) => {
    const { data } = await clientSupabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error("Unauthorized: Please sign in to continue.");
    return next({ headers: { Authorization: `Bearer ${token}` } });
  })
  .server(async ({ next }) => {
    const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const publishableKey =
      process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY;

    if (!supabaseUrl || !publishableKey) {
      const missing = [
        ...(!supabaseUrl ? ["SUPABASE_URL"] : []),
        ...(!publishableKey ? ["SUPABASE_PUBLISHABLE_KEY"] : []),
      ];
      throw new Error(`Missing required Supabase environment variable(s): ${missing.join(", ")}.`);
    }

    const request = getRequest();
    const authorization = request?.headers.get("authorization");
    if (!authorization?.startsWith("Bearer ")) {
      throw new Error("Unauthorized: A valid bearer token is required.");
    }
    const token = authorization.slice("Bearer ".length).trim();
    if (!token) throw new Error("Unauthorized: A valid bearer token is required.");

    const supabase = createClient<Database>(supabaseUrl, publishableKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    });

    let userId: string | undefined;
    let claims: any = null;
    try {
      const claimsResult = await supabase.auth.getClaims(token);
      if (claimsResult.data?.claims?.sub) {
        userId = claimsResult.data.claims.sub as string;
        claims = claimsResult.data.claims;
      }
    } catch {
      // Fall back to a server-verified user lookup for older JWT formats.
    }

    if (!userId) {
      const { data, error } = await supabase.auth.getUser(token);
      if (error || !data.user?.id) throw new Error("Unauthorized: Invalid or expired session.");
      userId = data.user.id;
      claims = data.user;
    }

    return next({ context: { supabase, userId, claims } });
  });
