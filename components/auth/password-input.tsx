"use client";

import { useState, type InputHTMLAttributes } from "react";

type PasswordInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  id: string;
  visibilityLabel: string;
};

export function PasswordInput({ visibilityLabel, className, disabled, id, ...props }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="flex items-stretch gap-2">
      <input {...props} id={id} disabled={disabled} type={visible ? "text" : "password"}
        className={`${className ?? ""} min-w-0 flex-1`} />
      <button type="button" disabled={disabled} aria-controls={id} aria-pressed={visible}
        aria-label={`${visible ? "Hide" : "Show"} ${visibilityLabel}`}
        className="min-h-11 shrink-0 rounded-md border border-slate-300 bg-white px-3 text-sm font-semibold text-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-50"
        onClick={() => setVisible((value) => !value)}>
        {visible ? "Hide" : "Show"}
      </button>
    </div>
  );
}
