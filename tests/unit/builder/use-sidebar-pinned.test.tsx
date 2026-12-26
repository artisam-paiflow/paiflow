import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALL_FEATURES_ON } from "@/lib/feature-flags";
import Palette from "@/components/builder/palette";
import { useHydrated } from "@/lib/hooks/use-hydrated";
import { SIDEBAR_PINNED_KEY, useSidebarPinned } from "@/components/builder/use-sidebar-pinned";

// jsdom has no matchMedia; the hook only asks whether the viewport is narrow.
function setViewport(narrow: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: narrow && query === "(max-width: 767px)",
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

/** The builder's wiring of the hook to the real palette, without React Flow. */
function Harness() {
  const { pinned, setPinned } = useSidebarPinned();
  const [open, setOpen] = useState(false);
  return (
    <Palette
      onAdd={() => {}}
      flowNodes={[]}
      features={ALL_FEATURES_ON}
      collapsed={!open && !pinned}
      pinned={pinned}
      onExpand={() => setOpen(true)}
      onTogglePin={() => setPinned(!pinned)}
    />
  );
}

const strip = () => screen.queryByRole("button", { name: "Expand blocks sidebar" });
const saved = () => localStorage.getItem(SIDEBAR_PINNED_KEY);

beforeEach(() => {
  localStorage.clear();
  setViewport(false);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("blocks panel default", () => {
  it("is pinned open on desktop when nothing is saved, without saving the default", () => {
    render(<Harness />);
    expect(screen.getByRole("button", { name: "Unpin sidebar" })).toBeTruthy();
    expect(strip()).toBeNull();
    expect(saved()).toBeNull();
  });

  it("is collapsed on a narrow screen when nothing is saved, without saving the default", () => {
    setViewport(true);
    render(<Harness />);
    expect(strip()).toBeTruthy();
    expect(saved()).toBeNull();
  });

  it("stays collapsed on desktop when unpinned was saved", () => {
    localStorage.setItem(SIDEBAR_PINNED_KEY, "false");
    render(<Harness />);
    expect(strip()).toBeTruthy();
  });

  it.each([false, true])("stays pinned when pinned was saved (narrow: %s)", (narrow) => {
    setViewport(narrow);
    localStorage.setItem(SIDEBAR_PINNED_KEY, "true");
    render(<Harness />);
    expect(screen.getByRole("button", { name: "Unpin sidebar" })).toBeTruthy();
  });

  it.each([
    [false, "Unpin sidebar"],
    [true, "Expand blocks sidebar"],
  ])("treats junk as no saved choice (narrow: %s)", (narrow, name) => {
    setViewport(narrow);
    localStorage.setItem(SIDEBAR_PINNED_KEY, "yes please");
    render(<Harness />);
    expect(screen.getByRole("button", { name })).toBeTruthy();
  });

  it("uses the default and still toggles when storage throws", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Unpin sidebar" }));
    expect(strip()).toBeTruthy();
  });
});

describe("blocks panel hydration", () => {
  /** The same gate BuilderClient puts in front of the builder. */
  function Gated() {
    return useHydrated() ? <Harness /> : <p>Loading</p>;
  }

  it("never puts a sidebar in the server's markup, and hydrates to the saved choice", () => {
    localStorage.setItem(SIDEBAR_PINNED_KEY, "false");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const container = document.createElement("div");
    document.body.append(container);
    container.innerHTML = renderToString(<Gated />);
    expect(container.innerHTML).toBe("<p>Loading</p>");

    render(<Gated />, { container, hydrate: true });
    expect(strip()).toBeTruthy();
    expect(errors).not.toHaveBeenCalled();
  });
});

describe("blocks panel controls", () => {
  it("saves each toggle, and a new mount honours it", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Unpin sidebar" }));
    expect(saved()).toBe("false");

    unmount();
    render(<Harness />);
    await user.click(strip()!);
    await user.click(screen.getByRole("button", { name: "Pin sidebar" }));
    expect(saved()).toBe("true");
  });

  it("labels the collapsed strip BLOCKS, and the label expands the panel", async () => {
    localStorage.setItem(SIDEBAR_PINNED_KEY, "false");
    const user = userEvent.setup();
    render(<Harness />);
    const label = screen.getByText("BLOCKS");
    expect(strip()!.contains(label)).toBe(true);

    await user.click(label);
    expect(screen.getByRole("button", { name: /On Receive/ })).toBeTruthy();
    expect(saved()).toBe("false");
  });
});
