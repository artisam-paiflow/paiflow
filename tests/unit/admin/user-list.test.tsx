import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/analytics/client", () => ({ track: vi.fn() }));

import AdminUserList from "@/components/admin/user-list";

type Users = Parameters<typeof AdminUserList>[0]["initial"];

const base = {
  role: "USER",
  analyticsAudience: "EXTERNAL",
  isActive: true,
  createdAt: "2026-12-01T00:00:00.000Z",
  lastLoginAt: null,
  lockedUntil: null,
  hasPassword: true,
} as const;
const users: Users = [
  { ...base, id: "u1", username: "maria.reviewer" },
  { ...base, id: "u2", username: "wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww", role: "ADMIN" },
  { ...base, id: "u3", username: "inactive-tester", isActive: false },
];

const fetchMock = vi.fn<typeof fetch>();
const ok = () => new Response(JSON.stringify({ data: {} }), { status: 200 });
const sent = () =>
  fetchMock.mock.calls.map(([url, init]) => [url, JSON.parse(String(init?.body))] as const);

// jsdom has <dialog> but not its modal methods.
const DIALOG_METHODS = ["showModal", "close"] as const;
const previous = DIALOG_METHODS.map((name) =>
  Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name),
);

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => ok());
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.setAttribute("open", "");
      // As browsers do: the first focusable element, whatever React focused on mount.
      this.querySelector("button")?.focus();
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  DIALOG_METHODS.forEach((name, i) => {
    const descriptor = previous[i];
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
  });
});

// The open dialog names the user too, in a <strong>.
const row = (username: string) =>
  within(screen.getByText(username, { selector: "span" }).parentElement!);
const role = (username: string) =>
  row(username).getAllByRole("combobox")[0] as unknown as HTMLSelectElement;
const button = (name: string) => screen.getByRole("button", { name });

describe("admin user list confirmation", () => {
  it("names the user and both roles, and sends nothing until confirmed", async () => {
    const user = userEvent.setup();
    const { container } = render(<AdminUserList initial={users} />);
    await user.selectOptions(role("maria.reviewer"), "ADMIN");

    expect(fetchMock).not.toHaveBeenCalled();
    expect(role("maria.reviewer").value).toBe("USER");
    const dialog = screen.getByRole("dialog", { name: "Change this user’s role?" });
    expect(dialog.textContent).toContain("maria.reviewer will change from USER to ADMIN");
    expect(dialog.textContent).toContain("signed out everywhere");
    expect(document.activeElement).toBe(button("Cancel"));
    const { violations } = await axe.run(container, { runOnly: ["wcag2a", "wcag2aa"] });
    expect(violations.map((v) => v.id)).toEqual([]);

    await user.click(button("Change role"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent()).toEqual([["/api/admin/users/u1", { role: "ADMIN" }]]);
    expect(role("maria.reviewer").value).toBe("ADMIN");
    expect(document.activeElement).toBe(role("maria.reviewer"));
  });

  it("cancelling a role change sends nothing and keeps the original role", async () => {
    const user = userEvent.setup();
    render(<AdminUserList initial={users} />);
    await user.selectOptions(role("wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww"), "USER");
    await user.click(button("Cancel"));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(role("wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww").value).toBe("ADMIN");
    expect(document.activeElement).toBe(role("wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww"));
  });

  it("asks before deactivating, then sends it once however often it is tapped", async () => {
    let respond: (r: Response) => void = () => {};
    fetchMock.mockImplementation(() => new Promise((resolve) => (respond = resolve)));
    const user = userEvent.setup();
    render(<AdminUserList initial={users} />);
    await user.click(row("maria.reviewer").getByRole("button", { name: "DEACTIVATE" }));

    expect(fetchMock).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Deactivate this user?" });
    expect(dialog.textContent).toContain("maria.reviewer will be deactivated");
    expect(dialog.textContent).toContain("signed out everywhere");

    const confirm = button("Deactivate");
    // Same tick: no re-render between the two taps.
    act(() => {
      confirm.click();
      confirm.click();
    });
    await user.click(button("Saving…"));
    await user.click(button("Cancel"));
    expect(fireEvent(dialog, new Event("cancel", { cancelable: true }))).toBe(false);
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(sent()).toEqual([["/api/admin/users/u1", { isActive: false }]]);

    await act(async () => respond(ok()));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(row("maria.reviewer").getByRole("button", { name: "ACTIVATE" })).toBeTruthy();
  });

  it("shows a refusal in the dialog, keeps the row as it was, and allows a retry", async () => {
    fetchMock.mockImplementationOnce(
      async () =>
        new Response(
          JSON.stringify({ error: { code: "FORBIDDEN", message: "Cannot deactivate yourself" } }),
          { status: 403 },
        ),
    );
    const user = userEvent.setup();
    render(<AdminUserList initial={users} />);
    await user.click(row("maria.reviewer").getByRole("button", { name: "DEACTIVATE" }));
    await user.click(button("Deactivate"));

    expect((await screen.findByRole("alert")).textContent).toBe("Cannot deactivate yourself");
    expect(row("maria.reviewer").getByRole("button", { name: "DEACTIVATE" })).toBeTruthy();

    await user.click(button("Deactivate"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("says the outcome is unknown when the connection drops", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const user = userEvent.setup();
    render(<AdminUserList initial={users} />);
    await user.selectOptions(role("maria.reviewer"), "ADMIN");
    await user.click(button("Change role"));

    expect((await screen.findByRole("alert")).textContent).toContain("could not be confirmed");
    expect(role("maria.reviewer").value).toBe("USER");
  });

  it.each([
    ["an HTML page", "<html><body>502 Bad Gateway</body></html>"],
    ["JSON that isn't the API's", JSON.stringify({ message: "Application failed to respond" })],
    ["a null JSON body", "null"],
  ])("does not claim a proxy 502 with %s was or wasn't saved", async (_, body) => {
    fetchMock.mockResolvedValueOnce(new Response(body, { status: 502 }));
    const user = userEvent.setup();
    render(<AdminUserList initial={users} />);
    await user.click(row("maria.reviewer").getByRole("button", { name: "DEACTIVATE" }));
    await user.click(button("Deactivate"));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "The change could not be confirmed. Reload the page to check this account before trying again.",
    );
    expect(row("maria.reviewer").getByRole("button", { name: "DEACTIVATE" })).toBeTruthy();
  });

  it("reactivates without asking", async () => {
    const user = userEvent.setup();
    render(<AdminUserList initial={users} />);
    await user.click(row("inactive-tester").getByRole("button", { name: "ACTIVATE" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent()).toEqual([["/api/admin/users/u3", { isActive: true }]]);
  });
});
