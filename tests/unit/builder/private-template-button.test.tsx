import { cleanup, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ALL_FEATURES_ON } from "@/lib/feature-flags";
// The guide requires extracted controls, never ConfigPanel itself.
vi.mock("@/components/builder/config-panel", () => ({ default: () => null }));
import BuilderClient from "@/components/builder/builder-client";

// jsdom lacks the layout APIs React Flow, the chat log and the sidebar call on mount.
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
    // framer-motion still uses the deprecated listener.
    addListener: () => {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ data: { items: [] } }), { status: 200 })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const builder = (privateTemplates?: boolean) => (
  <BuilderClient
    flowId="flow"
    initialName="Ordinary draft"
    initialGraph={{ nodes: [], edges: [] }}
    features={ALL_FEATURES_ON}
    network="testnet"
    {...(privateTemplates === undefined ? {} : { privateTemplates })}
  />
);
const button = () =>
  screen.queryByRole("button", { name: "Create private template from saved flow" });

it("offers Create private template by default", () => {
  render(builder());
  expect(button()).not.toBeNull();
});
it("hides Create private template while the private templates UI is off", () => {
  render(builder(false));
  expect(button()).toBeNull();
});
it("renders only the loader on the server, which can't know the sidebar's state", () => {
  const html = renderToString(builder());
  expect(html).toContain("Loading flow…");
  expect(html).not.toContain("BLOCKS");
});
