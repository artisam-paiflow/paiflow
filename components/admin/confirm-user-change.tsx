"use client";

import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { toastError } from "@/lib/friendly-toast";

/**
 * Asks before one admin change to one account. `onConfirm` sends the change and
 * resolves to `null` when it was saved, or to the message to show when it wasn't.
 * A change that needs typing adds a `field`, and `validate` stops a bad one being sent.
 */
export default function ConfirmUserChange({
  title,
  children,
  confirmLabel,
  returnFocusTo,
  field,
  initialFocus,
  validate,
  onConfirm,
  onClose,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  returnFocusTo: HTMLElement;
  field?: (busy: boolean) => ReactNode;
  /** Focused on opening; Cancel when left out. */
  initialFocus?: RefObject<HTMLElement | null>;
  validate?: () => boolean;
  onConfirm: () => Promise<string | null>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    dialog.current?.showModal();
    // showModal() focuses the first button, which confirms. React's autoFocus
    // runs before it and sets no attribute, so move to the safe choice here.
    (initialFocus ?? cancelButton).current?.focus();
  }, [initialFocus]);

  async function confirm() {
    // State lags a fast second tap; the ref doesn't.
    if (sending.current) return;
    setError(null);
    if (validate && !validate()) return;
    sending.current = true;
    setBusy(true);
    const failure = await onConfirm();
    sending.current = false;
    setBusy(false);
    if (failure === null) dialog.current?.close();
    // Android's back gesture can close the dialog mid-request; don't lose the failure.
    else if (!dialog.current) toastError(failure);
    else setError(failure);
  }

  function cancel() {
    if (!sending.current) dialog.current?.close();
  }

  // The buttons use aria-disabled while sending: `disabled` would drop keyboard
  // focus out of the dialog and lose it when a failure is shown.
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      className="bg-surface-container-low text-on-surface border-outline-variant/30 fixed inset-0 m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-2xl border p-0 shadow-[0_24px_80px_rgba(0,0,0,0.6)] backdrop:bg-black/70 backdrop:backdrop-blur-sm"
      onKeyDown={(event) => {
        // Chrome closes on a second Escape even when `cancel` is prevented.
        if (event.key === "Escape" && sending.current) event.preventDefault();
      }}
      onCancel={(event) => {
        if (sending.current) event.preventDefault();
      }}
      onClose={() => {
        // Safari doesn't focus a tapped button, so it has nothing to restore.
        returnFocusTo.focus();
        onClose();
      }}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void confirm();
        }}
      >
        <div className="p-6 sm:p-8">
          <h2
            id={titleId}
            className="font-display text-[24px] leading-tight font-semibold tracking-tight"
          >
            {title}
          </h2>
          <div
            id={descriptionId}
            className="text-body-md text-on-surface-variant mt-3 space-y-2 leading-relaxed [overflow-wrap:anywhere]"
          >
            {children}
          </div>
          {field?.(busy)}
          {error && (
            <p
              role="alert"
              className="border-error/20 bg-error/10 text-error text-body-sm mt-4 rounded-lg border px-3 py-2"
            >
              {error}
            </p>
          )}
        </div>
        <div className="border-outline-variant/20 bg-surface-container/50 flex flex-wrap justify-end gap-3 border-t px-6 py-4 sm:px-8">
          <button
            type="submit"
            aria-disabled={busy}
            className="bg-error text-on-error text-label-md focus-visible:ring-error hover:bg-error/90 inline-flex min-h-11 items-center justify-center rounded-lg px-5 py-2.5 font-mono font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-black focus-visible:outline-none aria-disabled:cursor-not-allowed aria-disabled:opacity-40"
          >
            {busy ? "Saving…" : confirmLabel}
          </button>
          <button
            type="button"
            ref={cancelButton}
            aria-disabled={busy}
            className="border-outline-variant/40 text-on-surface text-label-md hover:bg-surface-container-high focus-visible:ring-primary inline-flex min-h-11 items-center justify-center rounded-lg border px-5 py-2.5 font-mono font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-none aria-disabled:cursor-not-allowed aria-disabled:opacity-40"
            onClick={cancel}
          >
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}
