import { useEffect, type RefObject } from "react";

/** How often to ask whether an outstanding wallet request can still land. */
const SIGNING_CHECK_MS = 15_000;
/** Longer than the server's own 25-second limit. A lost request must not stop later checks. */
const ANSWER_TIMEOUT_MS = 30_000;

/** The wallet request a view is waiting on, and how to end it once it provably can't land. */
export type OutstandingSigning = { attemptId: string; expire: () => void };

/**
 * A wallet may never answer an expired request, and a phone browser is paused while its wallet
 * is open. So while a signature is outstanding, ask the server whether it can still land.
 *
 * `isExpired` must be true only for the server's own proof of expiry; if it throws, the outcome
 * stays unknown. `recheck` runs on return to the page when this view no longer waits for the
 * wallet itself. Both are captured once per attempt, so they must read only that attempt.
 */
export function useSigningExpiry({
  attemptId,
  signingRef,
  isExpired,
  recheck,
}: {
  /** The recorded attempt still in its `signing` phase, if any. */
  attemptId: string | undefined;
  signingRef: RefObject<OutstandingSigning | null>;
  isExpired: (signal: AbortSignal) => Promise<boolean>;
  recheck: () => void;
}): void {
  useEffect(() => {
    if (!attemptId) return;
    let live = true;
    let checking = false;
    const ours = () => {
      const signing = signingRef.current;
      return signing?.attemptId === attemptId ? signing : null;
    };
    const checkOutstanding = async () => {
      if (checking || document.visibilityState === "hidden" || !ours()) return;
      checking = true;
      try {
        if ((await isExpired(AbortSignal.timeout(ANSWER_TIMEOUT_MS))) && live) ours()?.expire();
      } catch {
        /* Unknown stays unknown; the next check asks again. */
      } finally {
        checking = false;
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "hidden") return;
      if (ours()) void checkOutstanding();
      else recheck();
    };
    const timer = setInterval(() => void checkOutstanding(), SIGNING_CHECK_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // One watcher per signing attempt; attempt IDs are unique across deployments and networks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attemptId]);
}
