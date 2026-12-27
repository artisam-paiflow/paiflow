"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";

/**
 * A wallet dialog over the whole screen. Render it at body level: in Safari an ancestor with a
 * `backdrop-filter`, such as `glass-panel`, confines `position: fixed` to itself.
 *
 * It isn't a native modal `<dialog>` because that would hide and disable the toasts that explain
 * a failed connection.
 */
export function WalletDialog({
  title,
  detail,
  onDismiss,
  dismissLabel,
  dismissDisabled = false,
  returnFocusRef,
  cover,
  children,
}: {
  title: string;
  detail: string;
  onDismiss: () => void;
  dismissLabel: string;
  dismissDisabled?: boolean;
  /** Safari doesn't focus a tapped button, so name the one to go back to when it is known. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  /** Drawn over the dialog's content, such as a waiting message. */
  cover?: ReactNode;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    ref.current?.focus();
    return () => {
      const target = returnFocusRef?.current ?? previous;
      if (target instanceof HTMLElement && target.isConnected) target.focus();
    };
  }, [returnFocusRef]);
  // On the document, because focus falls to the body when the focused button becomes disabled.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const panel = ref.current;
      if (!panel) return;
      if (event.key === "Escape") {
        if (!dismissDisabled) onDismiss();
        return;
      }
      if (event.key !== "Tab") return;
      const buttons = [...panel.querySelectorAll<HTMLElement>("button:not(:disabled)")];
      const at = buttons.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey ? at > 0 : at >= 0 && at < buttons.length - 1) return;
      event.preventDefault();
      ((event.shiftKey ? buttons.at(-1) : buttons[0]) ?? panel).focus();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [dismissDisabled, onDismiss]);
  return (
    <div
      data-locks-scroll
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="bg-surface-container relative flex max-h-full w-full max-w-xs flex-col overflow-hidden rounded-2xl shadow-2xl outline-none"
      >
        <div className="min-h-0 overflow-y-auto overscroll-contain p-6">
          <h3 className="text-label-lg text-on-background mb-1 text-center font-bold">{title}</h3>
          <p className="text-body-sm text-on-background/60 mb-5 text-center">{detail}</p>
          <div className="space-y-3">{children}</div>
          <button
            type="button"
            onClick={onDismiss}
            disabled={dismissDisabled}
            className="hover:bg-surface-container-high text-label-sm text-on-background/80 mt-4 min-h-11 w-full rounded-xl py-3 font-medium transition-colors disabled:opacity-50"
          >
            {dismissLabel}
          </button>
        </div>
        {cover}
      </div>
    </div>
  );
}
