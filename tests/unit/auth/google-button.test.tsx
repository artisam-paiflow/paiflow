import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GoogleButton from "@/components/auth/google-button";
import GoogleSignupForm from "@/components/auth/google-signup-form";
import LoginForm from "@/components/auth/login-form";
import { googleErrorMessage } from "@/lib/auth/google-messages";
import { PRIVACY_URL, TERMS_URL } from "@/lib/auth/terms";
const signIn = vi.hoisted(() => vi.fn());
vi.mock("next-auth/react", () => ({ signIn }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  vi.resetAllMocks();
});
describe("Google sign-in UI", () => {
  it("offers Google beside password sign-in and does not require password fields for Google", async () => {
    render(<LoginForm googleEnabled from="/flows" />);
    const password = screen.getByRole("button", { name: "SIGN IN" });
    const google = screen.getByRole("button", { name: "Continue with Google" });
    expect(google.parentElement?.parentElement).toBe(password.parentElement);
    expect(google.getAttribute("type")).toBe("button");
    expect(google.querySelector("img")?.getAttribute("src")).toBe("/google-g.png");
    await userEvent.click(google);
    expect(signIn).toHaveBeenCalledWith("google", { redirectTo: "/flows" });
  });
  it("starts Google sign-in with safe same-origin return navigation", async () => {
    render(<GoogleButton from="https://attacker.example/" />);
    await userEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(signIn).toHaveBeenCalledWith("google", { redirectTo: "/dashboard" });
  });
  it("requires explicit successful link consent before OAuth navigation", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({
        error: { message: "Sign out and sign in again, then link Google within five minutes." },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<GoogleButton link />);
    await userEvent.click(screen.getByRole("button", { name: "Link Google" }));
    expect(screen.getByRole("alert").textContent).toContain("Sign out and sign in again");
    expect(signIn).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/account/google/link",
      expect.objectContaining({ method: "POST", body: "{}" }),
    );
  });
  it("shows an inline error if Google initialization fails", async () => {
    signIn.mockRejectedValueOnce(new Error("private-provider-details"));
    render(<GoogleButton />);
    await userEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(screen.getByRole("alert").textContent).toBe(
      "Could not start Google sign-in. Please try again.",
    );
  });
  it("displays fixed copy for cancellation and collisions, never reflected provider text", () => {
    expect(googleErrorMessage("OAuthCallbackError")).toContain("cancelled");
    expect(googleErrorMessage("<script>private code</script>")).not.toContain("script");
    expect(googleErrorMessage("email-conflict")).toContain("link Google from Account settings");
  });
});

describe("Complete your signup form (#1293)", () => {
  function respond(status: number, body: unknown) {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: status < 300,
      status,
      json: async () => body,
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  function stubLocation() {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, origin: window.location.origin, assign });
    return assign;
  }
  function sent(fetchMock: ReturnType<typeof vi.fn>) {
    return JSON.parse(fetchMock.mock.calls[0]![1].body as string);
  }
  it("creates the account and signs in with the ticket, with no Google step", async () => {
    const fetchMock = respond(201, { data: { ticket: "one-use-ticket" } });
    signIn.mockResolvedValueOnce({ error: undefined });
    const assign = stubLocation();
    render(<GoogleSignupForm codeRequired suggestedUsername="maria.santos" from="/flows" />);
    expect(screen.queryByRole("button", { name: "Continue with Google" })).toBeNull();
    await userEvent.type(screen.getByLabelText("Access code"), " event-code ");
    await userEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await userEvent.click(screen.getByRole("button", { name: "CREATE ACCOUNT" }));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/google/signup",
      expect.objectContaining({ method: "POST" }),
    );
    expect(sent(fetchMock)).toEqual({
      code: "event-code",
      username: "maria.santos",
      acceptTerms: true,
    });
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(signIn).toHaveBeenCalledWith("credentials", {
      passkeyTicket: "one-use-ticket",
      redirect: false,
    });
    expect(assign).toHaveBeenCalledWith("/flows");
  });
  it("asks only for a username and the terms when codes are off, and allows an edited name", async () => {
    const fetchMock = respond(201, { data: { ticket: "t" } });
    signIn.mockResolvedValueOnce({});
    const assign = stubLocation();
    render(<GoogleSignupForm codeRequired={false} suggestedUsername="maria.santos" />);
    expect(screen.queryByLabelText("Access code")).toBeNull();
    const username = screen.getByLabelText("Username");
    await userEvent.clear(username);
    await userEvent.type(username, "maria.builds");
    await userEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await userEvent.click(screen.getByRole("button", { name: "CREATE ACCOUNT" }));
    expect(sent(fetchMock)).toEqual({ username: "maria.builds", acceptTerms: true });
    expect(assign).toHaveBeenCalledWith("/dashboard");
  });
  it("links the Terms and Privacy Policy and sends nothing until the box is ticked", async () => {
    const fetchMock = respond(201, { data: { ticket: "t" } });
    render(<GoogleSignupForm codeRequired={false} suggestedUsername="maria.santos" />);
    expect(screen.getByRole("link", { name: /Terms of Service/ }).getAttribute("href")).toBe(
      TERMS_URL,
    );
    expect(screen.getByRole("link", { name: /Privacy Policy/ }).getAttribute("href")).toBe(
      PRIVACY_URL,
    );
    await userEvent.click(screen.getByRole("button", { name: "CREATE ACCOUNT" }));
    expect(
      screen.getByText("Accept the Terms of Service and Privacy Policy to continue."),
    ).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("checks the username and code on the client before sending", async () => {
    const fetchMock = respond(201, { data: { ticket: "t" } });
    render(<GoogleSignupForm codeRequired suggestedUsername="" />);
    await userEvent.type(screen.getByLabelText("Username"), "a b");
    await userEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await userEvent.click(screen.getByRole("button", { name: "CREATE ACCOUNT" }));
    expect(screen.getByText("Enter the access code from your organizer.")).toBeTruthy();
    expect(screen.getByLabelText("Username").getAttribute("aria-invalid")).toBe("true");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("shows the server's field error next to the field and lets the person retry", async () => {
    respond(422, {
      error: {
        code: "VALIDATION",
        message: "This username is taken. Choose another.",
        fields: { username: ["This username is taken. Choose another."] },
      },
    });
    render(<GoogleSignupForm codeRequired={false} suggestedUsername="maria.santos" />);
    await userEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await userEvent.click(screen.getByRole("button", { name: "CREATE ACCOUNT" }));
    expect(screen.getByText("This username is taken. Choose another.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "CREATE ACCOUNT" })).toBeTruthy();
    expect(signIn).not.toHaveBeenCalled();
  });
  it("grows the code field when codes were switched on after the page loaded", async () => {
    respond(422, {
      error: {
        code: "VALIDATION",
        message: "Enter the access code from your organizer.",
        fields: { code: ["Enter the access code from your organizer."] },
      },
    });
    render(<GoogleSignupForm codeRequired={false} suggestedUsername="maria.santos" />);
    expect(screen.queryByLabelText("Access code")).toBeNull();
    await userEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await userEvent.click(screen.getByRole("button", { name: "CREATE ACCOUNT" }));
    const codeField = screen.getByLabelText("Access code");
    expect(screen.getByText("Enter the access code from your organizer.")).toBeTruthy();
    expect(document.activeElement).toBe(codeField);
    const fetchMock = respond(201, { data: { ticket: "t" } });
    signIn.mockResolvedValueOnce({});
    stubLocation();
    await userEvent.type(codeField, "event-code");
    await userEvent.click(screen.getByRole("button", { name: "CREATE ACCOUNT" }));
    expect(sent(fetchMock)).toMatchObject({ code: "event-code" });
  });
  it("moves focus to the field the server refused, so its error is announced", async () => {
    respond(422, {
      error: {
        code: "VALIDATION",
        message: "This username is taken. Choose another.",
        fields: { username: ["This username is taken. Choose another."] },
      },
    });
    render(<GoogleSignupForm codeRequired={false} suggestedUsername="maria.santos" />);
    await userEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await userEvent.click(screen.getByRole("button", { name: "CREATE ACCOUNT" }));
    const username = screen.getByLabelText("Username");
    expect(document.activeElement).toBe(username);
    expect(username.getAttribute("aria-describedby")).toBe("google-username-error");
  });
  it.each([404, 409])(
    "offers Continue with Google again when the pending sign-up cannot continue (%i)",
    async (status) => {
      respond(status, { error: { message: "Your Google sign-in has expired." } });
      render(<GoogleSignupForm codeRequired={false} suggestedUsername="maria.santos" />);
      await userEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
      await userEvent.click(screen.getByRole("button", { name: "CREATE ACCOUNT" }));
      expect(screen.getByRole("alert").textContent).toContain("expired");
      expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "CREATE ACCOUNT" })).toBeNull();
    },
  );
  it("sends the person through Google if the ticket sign-in fails after creation", async () => {
    respond(201, { data: { ticket: "t" } });
    signIn.mockResolvedValueOnce({ error: "CredentialsSignin" });
    const assign = stubLocation();
    render(<GoogleSignupForm codeRequired={false} suggestedUsername="maria.santos" />);
    await userEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await userEvent.click(screen.getByRole("button", { name: "CREATE ACCOUNT" }));
    expect(screen.getByRole("alert").textContent).toContain("Your account was created");
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
  });
});
