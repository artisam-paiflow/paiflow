import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GoogleButton from "@/components/auth/google-button";
import LoginForm from "@/components/auth/login-form";
import { googleErrorMessage } from "@/lib/auth/google-messages";
const signIn = vi.hoisted(() => vi.fn());
vi.mock("next-auth/react", () => ({ signIn }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  vi.clearAllMocks();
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

describe("Google code modal", () => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    };
  });
  it("shows the code field immediately on the signup screen and continues after validation", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ data: { ok: true } }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<GoogleButton signup codeScreen from="/flows/new" />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(signIn).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText("Access code"), "organizer-code");
    await userEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await userEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/google/signup",
      expect.objectContaining({
        body: JSON.stringify({ code: "organizer-code", acceptTerms: true }),
      }),
    );
    expect(signIn).toHaveBeenCalledWith("google", { redirectTo: "/flows/new" });
  });
  it("lets a new user edit the email suggestion before continuing", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ data: { ok: true } }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<GoogleButton signup codeScreen suggestedUsername="maria.santos" />);
    const input = screen.getByLabelText("Username");
    await userEvent.clear(input);
    await userEvent.type(input, "maria.private");
    await userEvent.type(screen.getByLabelText("Access code"), "code");
    await userEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await userEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/google/signup",
      expect.objectContaining({
        body: JSON.stringify({ code: "code", username: "maria.private", acceptTerms: true }),
      }),
    );
  });
  it("opens the code modal before OAuth and automatically continues after server validation", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ data: { ok: true } }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<GoogleButton signup />);
    await userEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(signIn).not.toHaveBeenCalled();
    const input = screen.getByLabelText("Access code");
    await userEvent.type(input, "hackathon-code");
    await userEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await userEvent.click(screen.getAllByRole("button", { name: "Continue with Google" })[1]!);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/google/signup",
      expect.objectContaining({
        body: JSON.stringify({ code: "hackathon-code", acceptTerms: true }),
      }),
    );
    expect(signIn).toHaveBeenCalledWith("google", { redirectTo: "/dashboard" });
  });
  it("keeps expired/disabled code feedback in the modal and does not start OAuth", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({
          error: { message: "This code is disabled. Ask your organizer for a new code." },
        }),
      }),
    );
    render(<GoogleButton signup />);
    await userEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    await userEvent.type(screen.getByLabelText("Access code"), "disabled-code");
    await userEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await userEvent.click(screen.getAllByRole("button", { name: "Continue with Google" })[1]!);
    expect(screen.getByRole("alert").textContent).toContain("disabled");
    expect(signIn).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
describe("Google sign-up without an access code (#1293)", () => {
  it("asks only for a username and never sends a code", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ data: { ok: true } }) });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <GoogleButton signup codeScreen codeRequired={false} suggestedUsername="maria.santos" />,
    );
    expect(screen.queryByLabelText("Access code")).toBeNull();
    expect(screen.queryByText(/access code/i)).toBeNull();
    const input = screen.getByLabelText("Username");
    await userEvent.clear(input);
    await userEvent.type(input, "maria.tester");
    await userEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await userEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/google/signup",
      expect.objectContaining({
        body: JSON.stringify({ username: "maria.tester", acceptTerms: true }),
      }),
    );
    expect(signIn).toHaveBeenCalled();
  });
  it("can continue with an empty username, using the email prefix server-side", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ data: { ok: true } }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<GoogleButton signup codeScreen codeRequired={false} />);
    await userEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await userEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/google/signup",
      expect.objectContaining({ body: JSON.stringify({ acceptTerms: true }) }),
    );
  });
});
describe("Terms acceptance at Google sign-up (#1293)", () => {
  it("links Terms and Privacy and blocks OAuth until the box is ticked", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ data: { ok: true } }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<GoogleButton signup codeScreen codeRequired={false} />);
    const terms = screen.getByRole("link", { name: /^Terms of Service\s*\(opens in a new tab\)$/ });
    const privacy = screen.getByRole("link", { name: /^Privacy Policy\s*\(opens in a new tab\)$/ });
    // Marked by underline, not colour alone (WCAG 1.4.1).
    expect(terms.className).toContain("underline");
    expect(privacy.className).toContain("underline");
    expect(terms.getAttribute("href")).toBe("https://beta.paiflow.xyz/terms.html");
    expect(privacy.getAttribute("href")).toBe("https://beta.paiflow.xyz/privacy.html");
    expect(terms.getAttribute("rel")).toContain("noopener");
    const box = screen.getByRole("checkbox", { name: /I agree/ }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(box.required).toBe(true);
    box.required = false; // bypass native validation to reach the form's own check
    await userEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(screen.getByRole("alert").textContent).toContain("Accept the Terms of Service");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(signIn).not.toHaveBeenCalled();
  });
  it("shows the server's terms error if the request is refused", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({
          error: {
            message: "Validation failed",
            fields: {
              acceptTerms: ["Accept the Terms of Service and Privacy Policy to continue."],
            },
          },
        }),
      }),
    );
    render(<GoogleButton signup codeScreen codeRequired={false} />);
    await userEvent.click(screen.getByRole("checkbox", { name: /I agree/ }));
    await userEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(screen.getByRole("alert").textContent).toContain("Accept the Terms of Service");
    expect(signIn).not.toHaveBeenCalled();
  });
});
