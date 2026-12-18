"use client";
import { useEffect, useRef, useState } from "react";
import { signIn } from "next-auth/react";
import { GoogleUsernameSchema } from "@/lib/auth/google-username";
import { PRIVACY_URL, TERMS_REQUIRED_MESSAGE, TERMS_URL } from "@/lib/auth/terms";
import { safeReturnPath } from "@/lib/safe-return-path";
import GoogleButton from "./google-button";

type Fields = { username?: string; code?: string; acceptTerms?: string };

const USERNAME_HINT = "Use 3–32 letters, numbers, dots, underscores or hyphens.";

/**
 * Complete your signup (#1293): Google has already confirmed who the person is,
 * so this form only collects a username, the Terms acceptance and, while codes
 * are on, the organizer's access code. Create account signs them straight in;
 * there is no second Google step.
 */
export default function GoogleSignupForm({
  codeRequired,
  suggestedUsername,
  from,
  authOrigin,
}: {
  /** Mirrors `GOOGLE_SIGNUP_REQUIRES_CODE`; the server enforces it either way. */
  codeRequired: boolean;
  suggestedUsername: string;
  from?: string;
  authOrigin?: string;
}) {
  // Codes can be switched on after this page loaded; the server then names the
  // code field and the form grows it.
  const [needsCode, setNeedsCode] = useState(codeRequired);
  const [username, setUsername] = useState(suggestedUsername);
  const [code, setCode] = useState("");
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState<Fields>({});
  const [error, setError] = useState<string>();
  // The pending sign-up is gone (expired, used, or the account now exists):
  // the only way on is through Google again.
  const [restart, setRestart] = useState(false);
  const codeInput = useRef<HTMLInputElement>(null);
  const usernameInput = useRef<HTMLInputElement>(null);
  const termsInput = useRef<HTMLInputElement>(null);
  // Bumped on every refused submit so focus moves even when the same field
  // stays invalid. Focus makes a screen reader read the field and the error it
  // references through aria-describedby.
  const [refusals, setRefusals] = useState(0);
  useEffect(() => {
    if (!refusals) return;
    const first = fields.code
      ? codeInput
      : fields.username
        ? usernameInput
        : fields.acceptTerms
          ? termsInput
          : null;
    first?.current?.focus();
  }, [refusals, fields]);

  async function submit() {
    setError(undefined);
    const nextFields: Fields = {};
    if (username.trim() && !GoogleUsernameSchema.safeParse(username).success)
      nextFields.username = USERNAME_HINT;
    if (needsCode && !code.trim()) nextFields.code = "Enter the access code from your organizer.";
    if (!acceptTerms) nextFields.acceptTerms = TERMS_REQUIRED_MESSAGE;
    setFields(nextFields);
    if (Object.keys(nextFields).length) {
      setRefusals((count) => count + 1);
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/auth/google/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(needsCode ? { code: code.trim() } : {}),
          ...(username.trim() ? { username: username.trim() } : {}),
          acceptTerms,
        }),
      });
      const result = (await response.json().catch(() => null)) as {
        data?: { ticket?: string };
        error?: { code?: string; message?: string; fields?: Record<string, string[]> };
      } | null;
      const ticket = result?.data?.ticket;
      if (!response.ok || !ticket) {
        const serverFields = result?.error?.fields ?? {};
        const shown: Fields = {
          username: serverFields.username?.[0],
          code: serverFields.code?.[0],
          acceptTerms: serverFields.acceptTerms?.[0],
        };
        if (shown.code) setNeedsCode(true);
        setFields(shown);
        if (shown.username || shown.code || shown.acceptTerms) setRefusals((count) => count + 1);
        else setError(result?.error?.message ?? "Could not create your account. Please try again.");
        // 404: the pending sign-up expired or was used. 409: this Google account
        // or its email already has an account. Either way, Google sorts it out:
        // it signs the person in or explains the conflict.
        if (response.status === 404 || response.status === 409) setRestart(true);
        setBusy(false);
        return;
      }
      const signedIn = await signIn("credentials", { passkeyTicket: ticket, redirect: false });
      if (signedIn?.error) {
        setError("Your account was created. Continue with Google to sign in.");
        setRestart(true);
        setBusy(false);
        return;
      }
      window.location.assign(safeReturnPath(from, window.location.origin));
    } catch {
      setError("Could not create your account. Please try again.");
      setBusy(false);
    }
  }

  if (restart)
    return (
      <div className="glass-panel mt-md p-md grid gap-4 rounded-xl">
        <p role="alert" className="text-on-surface">
          {error}
        </p>
        <GoogleButton from={from} authOrigin={authOrigin} compact />
      </div>
    );

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      className="glass-panel mt-md p-md grid gap-4 rounded-xl"
    >
      <p className="text-on-surface-variant">
        {needsCode
          ? "Google has confirmed your account. Enter the access code from your organizer, choose a username and accept the terms."
          : "Google has confirmed your account. Choose a username and accept the terms."}
      </p>
      {needsCode ? (
        <div className="grid gap-2">
          <label htmlFor="google-signup-code">Access code</label>
          <input
            id="google-signup-code"
            ref={codeInput}
            autoFocus
            maxLength={128}
            autoComplete="off"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            disabled={busy}
            aria-invalid={Boolean(fields.code)}
            aria-describedby={fields.code ? "google-code-error" : undefined}
            className="border-outline-variant rounded-lg border bg-transparent p-3"
          />
          {fields.code ? (
            <span id="google-code-error" className="text-error text-body-sm">
              {fields.code}
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="grid gap-2">
        <label htmlFor="google-signup-username">Username</label>
        <input
          id="google-signup-username"
          ref={usernameInput}
          autoFocus={!needsCode}
          maxLength={32}
          autoComplete="username"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          disabled={busy}
          aria-invalid={Boolean(fields.username)}
          aria-describedby={fields.username ? "google-username-error" : "google-username-help"}
          className="border-outline-variant rounded-lg border bg-transparent p-3"
        />
        {fields.username ? (
          <span id="google-username-error" className="text-error text-body-sm">
            {fields.username}
          </span>
        ) : (
          <span id="google-username-help" className="text-on-surface-variant text-body-sm">
            This is what appears in Paiflow. {USERNAME_HINT}
          </span>
        )}
      </div>
      <div className="grid gap-2">
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            ref={termsInput}
            checked={acceptTerms}
            onChange={(event) => setAcceptTerms(event.target.checked)}
            disabled={busy}
            aria-invalid={Boolean(fields.acceptTerms)}
            aria-describedby={fields.acceptTerms ? "google-terms-error" : undefined}
            className="accent-primary mt-1 h-4 w-4 shrink-0"
          />
          <span>
            I agree to the{" "}
            <a
              href={TERMS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline underline-offset-4"
            >
              Terms of Service
              <span className="sr-only"> (opens in a new tab)</span>
            </a>{" "}
            and the{" "}
            <a
              href={PRIVACY_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline underline-offset-4"
            >
              Privacy Policy
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
            .
          </span>
        </label>
        {fields.acceptTerms ? (
          <span id="google-terms-error" className="text-error text-body-sm">
            {fields.acceptTerms}
          </span>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-error">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={busy}
        className="bg-primary px-md py-sm text-label-md text-on-primary inline-flex items-center justify-center gap-2 rounded-lg font-mono font-bold transition-all duration-200 hover:-translate-y-px hover:shadow-[0_0_20px_rgba(255,177,196,0.55)] active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0 disabled:hover:shadow-none"
      >
        {busy ? "CREATING…" : "CREATE ACCOUNT"}
      </button>
    </form>
  );
}
