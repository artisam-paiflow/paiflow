"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/** False in the server's markup and while hydrating it, true from then on. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
