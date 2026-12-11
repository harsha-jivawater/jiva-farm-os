import { redirect } from "next/navigation";
import { requestPasswordResetAction, signInAction } from "@/app/auth-actions";
import { BrandLogo } from "@/components/brand-logo";
import { LoginSubmitButton } from "@/components/auth/login-submit-button";
import { PasswordInput } from "@/components/auth/password-input";
import { ResetSubmitButton } from "@/components/auth/reset-submit-button";
import { authErrorMessage } from "@/lib/auth/messages";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import { postLoginPathForUser } from "@/lib/users/default-route";
import { getCurrentInternalUser } from "@/lib/users/current-user";
import {
  INTERNAL_EMAIL_DOMAIN_MESSAGE,
  isJivawaterEmail
} from "@/lib/users/validation";

type LoginPageProps = {
  searchParams: Promise<{
    error?: string;
    message?: string;
    next?: string;
    setup?: string;
  }>;
};

function getErrorMessage(error?: string) {
  if (!error) {
    return null;
  }

  if (error === "Please log in before continuing.") {
    return "Your session expired. Please log in again.";
  }

  if (error === "missing-supabase-config") {
    return "Supabase is not connected yet. Add your Supabase URL and anon key to .env.local.";
  }

  if (error === "missing-credentials") {
    return "Enter both email and password.";
  }

  return authErrorMessage(error);
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const configured = isSupabaseConfigured();
  const errorMessage = getErrorMessage(params.error);
  const successMessage = params.message;
  const nextPath = params.next;

  if (configured) {
    const supabase = await createClient();
    const {
      data: { user }
    } = await supabase.auth.getUser();

    if (user) {
      if (!isJivawaterEmail(user.email)) {
        await supabase.auth.signOut();
        redirect(
          `/login?error=${encodeURIComponent(INTERNAL_EMAIL_DOMAIN_MESSAGE)}`
        );
      }

      const profile = await getCurrentInternalUser(supabase, "/login");
      redirect(postLoginPathForUser(profile, nextPath));
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10">
      <section className="w-full max-w-md">
        <div className="mb-6 text-center">
          <BrandLogo className="max-h-20 w-[260px]" priority sizes="260px" />
          <h1 className="mt-4 text-2xl font-semibold text-slate-950">
            Internal login
          </h1>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
          {!configured ? (
            <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900">
              Connect Supabase before signing in. Use `.env.example` as the
              template for `.env.local`.
            </div>
          ) : null}

          {errorMessage ? (
            <div role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm leading-6 text-red-700">
              {errorMessage}
            </div>
          ) : null}

          {successMessage ? (
            <div role="status" className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-6 text-emerald-700">
              {successMessage}
            </div>
          ) : null}

          <form action={signInAction} className="space-y-4">
            <input name="next" type="hidden" value={nextPath ?? ""} />
            <div>
              <label
                className="mb-1.5 block text-sm font-medium text-slate-700"
                htmlFor="email"
              >
                Email
              </label>
              <input
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                required
                className="h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-950 outline-none transition placeholder:text-slate-400 focus:border-brand-600 focus:ring-2 focus:ring-brand-100"
                id="email"
                name="email"
                placeholder="name@jivawater.com"
                type="email"
              />
            </div>

            <div>
              <label
                className="mb-1.5 block text-sm font-medium text-slate-700"
                htmlFor="password"
              >
                Password
              </label>
              <PasswordInput
                autoComplete="current-password"
                visibilityLabel="password"
                className="h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-950 outline-none transition placeholder:text-slate-400 focus:border-brand-600 focus:ring-2 focus:ring-brand-100"
                id="password"
                name="password"
                placeholder="Your password"
                required
              />
            </div>

            <LoginSubmitButton isConfigured={configured} />
          </form>

          <details className="mt-4 rounded-md border border-slate-200 bg-slate-50 px-4 py-3">
            <summary className="cursor-pointer text-sm font-semibold text-brand-700">
              Forgot password?
            </summary>
            <form action={requestPasswordResetAction} className="mt-4 space-y-3">
              <p className="text-sm leading-6 text-slate-600">
                Request a link, open the newest reset email, then enter and save a new password.
                Opening the email link alone does not change your password.
              </p>
              <div>
                <label
                  className="mb-1.5 block text-sm font-medium text-slate-700"
                  htmlFor="reset_email"
                >
                  Work email
                </label>
                <input
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  className="h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-950 outline-none transition placeholder:text-slate-400 focus:border-brand-600 focus:ring-2 focus:ring-brand-100"
                  id="reset_email"
                  name="reset_email"
                  placeholder="name@jivawater.com"
                  type="email"
                />
              </div>
              <ResetSubmitButton isConfigured={configured} />
            </form>
          </details>

        </div>
      </section>
    </main>
  );
}
