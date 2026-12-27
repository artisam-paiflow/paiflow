"use client";

import { useEffect, useState } from "react";
import { signIn } from "next-auth/react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { safeReturnPath } from "@/lib/safe-return-path";
import { forgetSavedWallets } from "@/components/deploy/saved-wallet";
import GoogleButton from "@/components/auth/google-button";

// Keyed by the `reason` query param. A lookup rather than the param itself, so
// a crafted link cannot put its own words on the sign-in page.
const NOTICES: Record<string, string> = {
  "session-ended": "Your session has ended. Sign in again to continue.",
  "password-changed": "Password changed. Sign in with your new password.",
};

export default function LoginForm({
  from,
  error,
  reason,
  googleEnabled = false,
  authOrigin,
}: {
  from?: string;
  error?: string;
  reason?: string;
  googleEnabled?: boolean;
  authOrigin?: string;
}) {
  const notice = reason && Object.hasOwn(NOTICES, reason) ? NOTICES[reason] : undefined;
  // The server ended this session, so no page here had the chance to forget the wallet.
  useEffect(() => {
    if (reason === "session-ended") forgetSavedWallets();
  }, [reason]);
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function onSubmit(formData: FormData) {
    setSubmitting(true);
    const username = String(formData.get("username") ?? "").trim();
    const password = String(formData.get("password") ?? "");
    const res = await signIn("credentials", {
      username,
      password,
      redirect: false,
    });
    setSubmitting(false);
    if (res?.error) {
      toast.error("Invalid username or password");
      return;
    }
    window.location.href = safeReturnPath(from, window.location.origin);
  }

  return (
    <form action={onSubmit} className="glass-panel mt-md gap-md p-md grid rounded-xl">
      {notice ? (
        <p
          role="status"
          className="border-secondary/40 bg-secondary/10 text-label-sm text-secondary flex items-center gap-2 rounded border px-3 py-2 font-mono"
        >
          <span aria-hidden="true" className="material-symbols-outlined text-[14px]">
            info
          </span>
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="border-error/40 bg-error-container/30 text-label-sm text-error flex items-center gap-2 rounded border px-3 py-2 font-mono">
          <span className="material-symbols-outlined text-[14px]">error</span>
          {error}
        </p>
      ) : null}

      <Field label="Username" name="username" autoComplete="username" required />
      <Field
        label="Password"
        name="password"
        type={showPassword ? "text" : "password"}
        autoComplete="current-password"
        required
        minLength={1}
        trailingAction={
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? "Hide password" : "Show password"}
            className="text-on-surface-variant hover:text-on-surface absolute top-1/2 right-2 translate-y-[calc(-50%+3px)]"
          >
            <span className="material-symbols-outlined text-[16px]">
              {showPassword ? "visibility" : "visibility_off"}
            </span>
          </button>
        }
      />

      <div className="mt-2 flex flex-wrap items-start gap-2">
        {googleEnabled ? <GoogleButton from={from} authOrigin={authOrigin} compact /> : null}
        <button
          type="submit"
          disabled={submitting}
          className="bg-primary text-label-md text-on-primary inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-lg px-1 font-mono font-bold whitespace-nowrap transition-all duration-200 hover:-translate-y-px hover:shadow-[0_0_20px_rgba(255,177,196,0.55)] active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0 disabled:hover:shadow-none"
        >
          {submitting ? "SIGNING IN…" : "SIGN IN"}
          {!submitting && !googleEnabled ? (
            <span aria-hidden="true" className="material-symbols-outlined text-[16px]">
              arrow_forward
            </span>
          ) : null}
        </button>
      </div>
    </form>
  );
}

function Field({
  label,
  name,
  type = "text",
  autoComplete,
  required,
  minLength,
  maxLength,
  pattern,
  helper,
  trailingAction,
}: {
  label: string;
  name: string;
  type?: string;
  autoComplete?: string;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  helper?: string;
  trailingAction?: React.ReactNode;
}) {
  return (
    <label className="group grid gap-1.5">
      <span className="text-label-sm text-on-surface-variant group-focus-within:text-primary font-mono uppercase transition-colors">
        {label}
      </span>
      <div className="relative">
        <input
          name={name}
          type={type}
          autoComplete={autoComplete}
          required={required}
          minLength={minLength}
          maxLength={maxLength}
          pattern={pattern}
          className={cn(
            "border-outline-variant/40 bg-surface-container-lowest text-on-surface placeholder:text-outline-variant focus:border-primary focus:ring-primary w-full rounded border px-3 py-2 font-mono text-[14px] focus:ring-1 focus:outline-none",
            trailingAction && "pr-9",
          )}
        />
        {trailingAction}
      </div>
      {helper ? (
        <span className="text-label-sm text-on-surface-variant/70 font-mono">{helper}</span>
      ) : null}
    </label>
  );
}
