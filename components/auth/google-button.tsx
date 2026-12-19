"use client";
import { useState } from "react";
import { signIn } from "next-auth/react";
import { googleStartUrl } from "@/lib/auth/google-navigation";
import { safeReturnPath } from "@/lib/safe-return-path";
import { cn } from "@/lib/utils";
import styles from "./google-button.module.css";

/** Starts Google sign-in, or linking from Account settings. A new person signs
 * up from here too: Google confirms them once, and the callback sends them to
 * Complete your signup for a username and the Terms (#1293). */
export default function GoogleButton({
  from,
  link = false,
  authOrigin,
  compact = false,
}: {
  from?: string;
  link?: boolean;
  authOrigin?: string;
  compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function start() {
    setBusy(true);
    setError(undefined);
    try {
      // OAuth state cookies must live on the same host as the fixed callback.
      // Move the browser first when an environment also answers on aliases.
      const canonicalStart = googleStartUrl(authOrigin, window.location.origin, link, from);
      if (canonicalStart) {
        window.location.assign(canonicalStart);
        return;
      }
      if (link) {
        const response = await fetch("/api/account/google/link", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        });
        const result = await response.json();
        if (!response.ok)
          throw new Error(result.error?.message ?? "Could not start Google linking");
      }
      await signIn("google", {
        redirectTo: safeReturnPath(link ? "/account?googleLinked=1" : from, window.location.origin),
      });
    } catch (cause) {
      setError(
        link && cause instanceof Error
          ? cause.message
          : "Could not start Google sign-in. Please try again.",
      );
      setBusy(false);
    }
  }
  return (
    <div className={cn("grid gap-3", !compact && "mt-md")}>
      <button
        type="button"
        disabled={busy}
        onClick={() => void start()}
        className={
          link
            ? "border-outline-variant text-on-surface rounded-lg border px-4 py-3 disabled:opacity-50"
            : styles.googleButton
        }
      >
        {link ? busy ? "Connecting…" : "Link Google" : <GoogleButtonLabel busy={busy} />}
      </button>
      {error ? (
        <p role="alert" className="text-error text-body-sm">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function GoogleButtonLabel({ busy }: { busy: boolean }) {
  return (
    <>
      {/* Official Google brand asset; fixed dimensions preserve its proportions. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/google-g.png" alt="" width={20} height={20} className="shrink-0" />
      <span>{busy ? "Connecting…" : "Continue with Google"}</span>
    </>
  );
}
