"use client";

import { useId, useRef, useState } from "react";
import ConfirmUserChange from "@/components/admin/confirm-user-change";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/auth/password-limits";

/**
 * Asks for one account's new password. The text lives only in this component's
 * state, so it is gone once the dialog closes; never pass it to a message.
 */
export default function ResetUserPassword({
  username,
  isSelf,
  returnFocusTo,
  onConfirm,
  onClose,
}: {
  username: string;
  isSelf: boolean;
  returnFocusTo: HTMLElement;
  onConfirm: (password: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();

  function validate() {
    const problem =
      password.length < PASSWORD_MIN_LENGTH
        ? `Use at least ${PASSWORD_MIN_LENGTH} characters.`
        : password.length > PASSWORD_MAX_LENGTH
          ? `Use at most ${PASSWORD_MAX_LENGTH} characters.`
          : null;
    setError(problem);
    if (problem) input.current?.focus();
    return problem === null;
  }

  return (
    <ConfirmUserChange
      title={isSelf ? "Reset your own password?" : "Reset this user’s password?"}
      confirmLabel="Reset password"
      initialFocus={input}
      returnFocusTo={returnFocusTo}
      validate={validate}
      onConfirm={() => onConfirm(password)}
      onClose={onClose}
      field={(busy) => (
        <div className="mt-5">
          <label htmlFor={inputId} className="text-label-md text-on-surface font-mono">
            New password
          </label>
          <div className="relative mt-2">
            {/* No maxLength: it would cut a pasted password without saying so. */}
            <input
              ref={input}
              id={inputId}
              type={visible ? "text" : "password"}
              autoComplete="new-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              readOnly={busy}
              aria-required="true"
              aria-invalid={error !== null}
              aria-describedby={error ? `${errorId} ${hintId}` : hintId}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                setError(null);
              }}
              className="bg-surface-container-lowest border-outline-variant/60 text-on-surface focus-visible:border-primary focus-visible:ring-primary aria-invalid:border-error min-h-11 w-full rounded-lg border py-2 pr-12 pl-3 font-mono text-[16px] focus-visible:ring-1 focus-visible:outline-none"
            />
            <button
              type="button"
              aria-label={visible ? "Hide password" : "Show password"}
              onClick={() => setVisible((v) => !v)}
              className="text-on-surface-variant hover:text-on-surface focus-visible:ring-primary absolute inset-y-0 right-0 inline-flex w-11 items-center justify-center rounded-lg focus-visible:ring-2 focus-visible:outline-none"
            >
              <span aria-hidden="true" className="material-symbols-outlined text-[20px]">
                {visible ? "visibility" : "visibility_off"}
              </span>
            </button>
          </div>
          {error && (
            <p id={errorId} role="alert" className="text-error text-body-sm mt-2">
              {error}
            </p>
          )}
          <p id={hintId} className="text-body-sm text-on-surface-variant mt-2">
            {PASSWORD_MIN_LENGTH} to {PASSWORD_MAX_LENGTH} characters.
          </p>
        </div>
      )}
    >
      {isSelf ? (
        <p>
          This is your own account,{" "}
          <strong className="text-on-surface font-medium">{username}</strong>. You will be signed
          out everywhere, including here, and must sign in with the new password.
        </p>
      ) : (
        <p>
          <strong className="text-on-surface font-medium">{username}</strong> will be signed out
          everywhere and must sign in with the new password. Paiflow doesn’t send it to them.
        </p>
      )}
    </ConfirmUserChange>
  );
}
