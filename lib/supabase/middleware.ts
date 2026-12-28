import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@/lib/supabase/database.types";
import {
  isSupabaseConfigured,
  requireSupabaseEnv
} from "@/lib/supabase/env";

export async function updateSession(request: NextRequest) {
  if (!isSupabaseConfigured()) {
    return NextResponse.next({ request });
  }

  const { url, anonKey } = requireSupabaseEnv();
  let response = NextResponse.next({ request });
  const supabase = createServerClient<Database>(url, anonKey, {
    global: {
      // Cancel the actual auth request so it cannot rotate cookies after return.
      fetch: (input, init) => {
        const timeout = AbortSignal.timeout(8000);
        const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
        return fetch(input, { ...init, signal });
      }
    },
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headersToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
        Object.entries(headersToSet).forEach(([name, value]) =>
          response.headers.set(name, value)
        );
      }
    }
  });

  // Refresh before Server Components run so they all receive one valid session.
  try {
    const { error } = await supabase.auth.getClaims();
    if (error && error.name === "AuthRetryableFetchError") {
      console.warn("[auth] Temporary refresh failure");
    }
  } catch {
    console.warn("[auth] Session refresh unavailable");
  }

  return response;
}
