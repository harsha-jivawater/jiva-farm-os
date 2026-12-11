"use client";

import { useFormStatus } from "react-dom";

export function ResetSubmitButton({ isConfigured }: { isConfigured: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={!isConfigured || pending} aria-busy={pending}
      className="min-h-11 w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400">
      {pending ? "Sending reset link..." : "Send reset link"}
    </button>
  );
}
