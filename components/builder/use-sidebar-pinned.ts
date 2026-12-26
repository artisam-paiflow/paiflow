"use client";

import { useCallback, useState } from "react";
import { NARROW_VIEWPORT_QUERY, useMediaQuery } from "@/lib/hooks/use-media-query";

export const SIDEBAR_PINNED_KEY = "sidebarPinned";

/** The saved choice, or null when there is none, it is junk, or storage is blocked. */
function readPreference(): boolean | null {
  try {
    const saved = window.localStorage.getItem(SIDEBAR_PINNED_KEY);
    return saved === "true" ? true : saved === "false" ? false : null;
  } catch {
    return null;
  }
}

/**
 * Whether the Blocks panel is pinned open. A saved choice wins; without one it
 * is pinned on desktop and collapsed below `md`, where it would cover the screen.
 * Only `setPinned` writes to storage, so the default is never saved.
 *
 * Reads storage on the first render, so mount it only after hydration (the
 * builder does, behind `useHydrated`).
 */
export function useSidebarPinned() {
  const narrow = useMediaQuery(NARROW_VIEWPORT_QUERY);
  const [preference, setPreference] = useState(readPreference);

  const setPinned = useCallback((next: boolean) => {
    setPreference(next);
    try {
      window.localStorage.setItem(SIDEBAR_PINNED_KEY, String(next));
    } catch {
      // Storage is blocked: the choice lasts until the page is reloaded.
    }
  }, []);

  return { pinned: preference ?? !narrow, setPinned };
}
