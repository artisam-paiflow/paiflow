import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/analytics/client", () => ({ track: vi.fn() }));

import { toast } from "sonner";
import AdminUserList from "@/components/admin/user-list";
import { PatchAnalyticsAccountSchema } from "@/lib/analytics/account-schema";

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
  { ...base, id: "me", username: "admin.self", role: "ADMIN" },
  { ...base, id: "u4", username: "google-only", hasPassword: false },
  { ...base, id: "u5", username: "sandbox-visitor", role: "SANDBOX", analyticsAudience: "SANDBOX" },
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
    const { container } = render(<AdminUserList initial={users} currentUserId="me" />);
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

  it("tells admins changing their own role that they are signed out here too", async () => {
    const user = userEvent.setup();
    render(<AdminUserList initial={users} currentUserId="me" />);
    await user.selectOptions(role("admin.self"), "USER");
    expect(screen.getByRole("dialog").textContent).toContain(
      "will be signed out everywhere, including here.",
    );
  });

  it("cancelling a role change sends nothing and keeps the original role", async () => {
    const user = userEvent.setup();
    render(<AdminUserList initial={users} currentUserId="me" />);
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
    render(<AdminUserList initial={users} currentUserId="me" />);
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
    render(<AdminUserList initial={users} currentUserId="me" />);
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
    render(<AdminUserList initial={users} currentUserId="me" />);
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
    render(<AdminUserList initial={users} currentUserId="me" />);
    await user.click(row("maria.reviewer").getByRole("button", { name: "DEACTIVATE" }));
    await user.click(button("Deactivate"));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "The change could not be confirmed. Reload the page to check this account before trying again.",
    );
    expect(row("maria.reviewer").getByRole("button", { name: "DEACTIVATE" })).toBeTruthy();
  });

  it("reactivates without asking", async () => {
    const user = userEvent.setup();
    render(<AdminUserList initial={users} currentUserId="me" />);
    await user.click(row("inactive-tester").getByRole("button", { name: "ACTIVATE" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent()).toEqual([["/api/admin/users/u3", { isActive: true }]]);
  });
});

describe("admin password reset", () => {
  // 13 characters, with the edge spaces a trim would remove.
  const PASSWORD = " made-up pw1 ";
  const field = () =>
    screen.getByLabelText("New password", { selector: "input" }) as HTMLInputElement;
  const open = async (username = "maria.reviewer") => {
    const user = userEvent.setup();
    const view = render(<AdminUserList initial={users} currentUserId="me" />);
    await user.click(row(username).getByRole("button", { name: "RESET PW" }));
    return { user, ...view };
  };

  it("names the user, hides the password, and sends exactly what was typed once confirmed", async () => {
    const { user, container } = await open();
    const dialog = screen.getByRole("dialog", { name: "Reset this user’s password?" });
    expect(dialog.textContent).toContain("maria.reviewer will be signed out everywhere");
    expect(document.activeElement).toBe(field());
    expect(field().type).toBe("password");
    expect(field().autocomplete).toBe("new-password");
    const { violations } = await axe.run(container, { runOnly: ["wcag2a", "wcag2aa"] });
    expect(violations.map((v) => v.id)).toEqual([]);

    await user.type(field(), PASSWORD);
    await user.click(button("Show password"));
    expect(field().type).toBe("text");
    await user.click(button("Hide password"));
    expect(field().type).toBe("password");
    expect(fetchMock).not.toHaveBeenCalled();

    await user.type(field(), "{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent()).toEqual([["/api/admin/users/u1", { resetPassword: PASSWORD }]]);
    expect(JSON.stringify(vi.mocked(toast.success).mock.calls)).not.toContain(PASSWORD.trim());
    const trigger = row("maria.reviewer").getByRole("button", { name: "RESET PW" });
    expect(document.activeElement).toBe(trigger);

    await user.click(trigger);
    expect(field().value).toBe("");
  });

  it.each([
    ["empty", 0, "Use at least 12 characters."],
    ["too short", 11, "Use at least 12 characters."],
    ["too long", 257, "Use at most 256 characters."],
  ])("explains %s at the field and sends nothing", async (_, length, message) => {
    const { user } = await open();
    fireEvent.change(field(), { target: { value: "x".repeat(length) } });
    await user.click(button("Reset password"));

    expect(screen.getByRole("alert").textContent).toBe(message);
    expect(field().getAttribute("aria-invalid")).toBe("true");
    expect(field().getAttribute("aria-describedby")).toContain(screen.getByRole("alert").id);
    expect(document.activeElement).toBe(field());
    expect(field().value).toHaveLength(length);
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(field(), { target: { value: "x".repeat(length ? 256 : 12) } });
    expect(field().getAttribute("aria-invalid")).toBe("false");
    await user.click(button("Reset password"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });

  it("cancelling sends nothing and forgets what was typed", async () => {
    const { user } = await open();
    await user.type(field(), PASSWORD);
    await user.click(button("Cancel"));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    await user.click(row("maria.reviewer").getByRole("button", { name: "RESET PW" }));
    expect(field().value).toBe("");
  });

  it("sends one request however often it is submitted, and can't close while saving", async () => {
    let respond: (r: Response) => void = () => {};
    fetchMock.mockImplementation(() => new Promise((resolve) => (respond = resolve)));
    const { user } = await open();
    await user.type(field(), PASSWORD);
    const confirm = button("Reset password");
    act(() => {
      confirm.click();
      confirm.click();
    });
    await user.type(field(), "more{Enter}");
    await user.click(button("Cancel"));
    expect(fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }))).toBe(
      false,
    );
    expect(fireEvent.keyDown(field(), { key: "Escape" })).toBe(false);
    expect(field().value).toBe(PASSWORD);
    expect(sent()).toEqual([["/api/admin/users/u1", { resetPassword: PASSWORD }]]);

    await act(async () => respond(ok()));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    [
      "the API's refusal",
      async () =>
        new Response(JSON.stringify({ error: { code: "RATE_LIMITED", message: "Slow down" } }), {
          status: 429,
        }),
      "Slow down",
    ],
    [
      "an unknown outcome after a proxy error",
      async () => new Response("<html>504</html>", { status: 504 }),
      "The reset could not be confirmed, so the password may or may not have changed. It is safe to try again with the same password.",
    ],
    [
      "an unknown outcome after a dropped connection",
      async () => {
        throw new TypeError("Failed to fetch");
      },
      "The reset could not be confirmed, so the password may or may not have changed. It is safe to try again with the same password.",
    ],
  ])("shows %s, keeps the typed password, and allows a retry", async (_, respond, message) => {
    fetchMock.mockImplementationOnce(respond);
    const { user } = await open();
    await user.type(field(), PASSWORD);
    await user.click(button("Reset password"));

    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(field().value).toBe(PASSWORD);
    await user.click(button("Reset password"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent()[1]).toEqual(["/api/admin/users/u1", { resetPassword: PASSWORD }]);
  });

  it("tells admins resetting their own password that they are signed out here too", async () => {
    await open("admin.self");
    const dialog = screen.getByRole("dialog", { name: "Reset your own password?" });
    expect(dialog.textContent).toContain("admin.self");
    expect(dialog.textContent).toContain("signed out everywhere, including here");
  });

  it.each([
    [6, "Use at least 12 characters."],
    [200, null],
  ])("counts %i emoji the way the API does", async (count, message) => {
    const password = "😀".repeat(count);
    expect(PatchAnalyticsAccountSchema.safeParse({ resetPassword: password }).success).toBe(
      message === null,
    );
    const { user } = await open();
    fireEvent.change(field(), { target: { value: password } });
    await user.click(button("Reset password"));

    if (message) {
      expect(screen.getByRole("alert").textContent).toBe(message);
      expect(fetchMock).not.toHaveBeenCalled();
    } else {
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(sent()).toEqual([["/api/admin/users/u1", { resetPassword: password }]]);
    }
  });

  describe("and the admin's own session", () => {
    const PAGE = "http://localhost/admin/users";
    const reset = async (username: string) => {
      vi.stubGlobal("location", { href: PAGE });
      const { user } = await open(username);
      await user.type(field(), PASSWORD);
      await user.click(button("Reset password"));
      return user;
    };
    const refuse = (status: number, code: string, message: string) =>
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code, message } }), { status }),
      );

    it("goes to sign-in after saving their own password", async () => {
      await reset("admin.self");
      await waitFor(() => expect(window.location.href).toBe("/api/auth/stale-session"));
    });

    it("stays after saving someone else's", async () => {
      await reset("maria.reviewer");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(window.location.href).toBe(PAGE);
    });

    it("stays when their own reset is refused", async () => {
      refuse(429, "RATE_LIMITED", "Slow down");
      await reset("admin.self");
      expect((await screen.findByRole("alert")).textContent).toBe("Slow down");
      expect(window.location.href).toBe(PAGE);
    });

    it("explains a lost response, then goes to sign-in when the retry is a 401", async () => {
      fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      const user = await reset("admin.self");
      expect((await screen.findByRole("alert")).textContent).toBe(
        "The reset could not be confirmed. You may already be signed out. Reload the page; if you’re asked to sign in, try the new password first.",
      );
      expect(window.location.href).toBe(PAGE);

      vi.mocked(toast.success).mockClear();
      refuse(401, "UNAUTHENTICATED", "Authentication required");
      await user.click(button("Reset password"));
      await waitFor(() => expect(window.location.href).toBe("/api/auth/stale-session"));
      expect(toast.success).not.toHaveBeenCalled();
    });
  });

  it.each(["google-only", "sandbox-visitor"])("offers no reset for %s", (username) => {
    render(<AdminUserList initial={users} currentUserId="me" />);
    expect(row(username).queryByRole("button", { name: "RESET PW" })).toBeNull();
  });
});
