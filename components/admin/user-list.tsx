"use client";

import { useState } from "react";
import { toast } from "sonner";
import { toastError } from "@/lib/friendly-toast";
import ConfirmUserChange from "@/components/admin/confirm-user-change";
import ResetUserPassword from "@/components/admin/reset-user-password";

type AdminUser = {
  id: string;
  username: string;
  role: "ADMIN" | "USER" | "SANDBOX";
  analyticsAudience: "INTERNAL" | "EXTERNAL" | "SANDBOX" | "UNCLASSIFIED";
  isActive: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  lockedUntil: string | null;
  hasPassword: boolean;
};

/** A change that is only sent once the admin confirms it. */
type PendingChange = {
  user: AdminUser;
  change: { role: "ADMIN" | "USER" } | { isActive: false };
  trigger: HTMLElement;
};

type PendingReset = { user: AdminUser; trigger: HTMLElement };

// Below `lg` the table has no room for its columns, so each row is a card with
// its own labels. `lg:contents` removes the wrapper and leaves the grid cell.
const CELL = "flex min-w-0 flex-col items-start gap-1 lg:contents";
const CELL_LABEL = "text-label-sm text-on-surface-variant font-mono lg:hidden";
const SELECT = "admin-input max-lg:min-h-11 max-lg:w-full max-lg:text-body-md!";
const ROW_BUTTON =
  "border-outline-variant/40 text-label-sm text-on-surface-variant hover:border-primary/40 hover:text-on-surface rounded border px-2 py-0.5 font-mono transition-colors max-lg:min-h-11 max-lg:px-4";

const OUTCOME_UNKNOWN =
  "The change could not be confirmed. Reload the page to check this account before trying again.";
// Reloading can't show whether a password changed.
const RESET_OUTCOME_UNKNOWN =
  "The reset could not be confirmed, so the password may or may not have changed. It is safe to try again with the same password.";
// Admins' own reset ends their session, so a retry would only be refused.
const OWN_RESET_OUTCOME_UNKNOWN =
  "The reset could not be confirmed. You may already be signed out. Reload the page; if you’re asked to sign in, try the new password first.";

export default function AdminUserList({
  initial,
  currentUserId,
}: {
  initial: AdminUser[];
  currentUserId: string;
}) {
  const [users, setUsers] = useState<AdminUser[]>(initial);
  const [showCreate, setShowCreate] = useState(false);
  const [pending, setPending] = useState<PendingChange | null>(null);
  const [resetting, setResetting] = useState<PendingReset | null>(null);

  /** Sends one change. Resolves to the API's error body, or `null` when it was saved. */
  async function save(id: string, body: Record<string, unknown>): Promise<unknown> {
    const r = await fetch(`/api/admin/users/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!r.ok) return (await r.json().catch(() => null)) ?? {};
    toast.success("Updated.");
    setUsers((u) =>
      u.map((x) =>
        x.id === id
          ? {
              ...x,
              ...(typeof body.isActive === "boolean" ? { isActive: body.isActive } : {}),
              ...(body.role ? { role: body.role as AdminUser["role"] } : {}),
              ...(body.analyticsAudience
                ? { analyticsAudience: body.analyticsAudience as AdminUser["analyticsAudience"] }
                : {}),
              ...(body.unlock ? { lockedUntil: null } : {}),
            }
          : x,
      ),
    );
    return null;
  }

  async function patch(id: string, body: Record<string, unknown>) {
    const failure = await save(id, body);
    if (failure !== null) toastError(failure, "Failed");
  }

  /**
   * For a dialog: resolves to the message to show, or `null` when it was saved.
   * With `closeIfSignedOut`, a 401 also resolves to `null`; the caller leaves the page.
   */
  async function saveConfirmed(
    id: string,
    body: Record<string, unknown>,
    outcomeUnknown: string,
    closeIfSignedOut = false,
  ): Promise<string | null> {
    try {
      const failure = await save(id, body);
      if (failure === null) return null;
      // Only the API's own error body is an answer. A proxy's 502 or 504 can
      // arrive after the change was committed.
      const error = (failure as { error?: { code?: unknown; message?: unknown } }).error;
      if (closeIfSignedOut && error?.code === "UNAUTHENTICATED") return null;
      const message = error?.message;
      return typeof message === "string" && message ? message : outcomeUnknown;
    } catch {
      return outcomeUnknown;
    }
  }

  async function resetPassword(id: string, password: string): Promise<string | null> {
    const isSelf = id === currentUserId;
    const failure = await saveConfirmed(
      id,
      { resetPassword: password },
      isSelf ? OWN_RESET_OUTCOME_UNKNOWN : RESET_OUTCOME_UNKNOWN,
      isSelf,
    );
    // This session has ended too. This route clears the cookie on the way to /login.
    if (failure === null && isSelf) {
      window.location.href = "/api/auth/stale-session";
    }
    return failure;
  }

  async function create(form: FormData) {
    const r = await fetch("/api/admin/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        username: String(form.get("username") ?? ""),
        password: String(form.get("password") ?? ""),
        role: String(form.get("role") ?? "USER"),
        analyticsAudience: String(form.get("analyticsAudience") ?? ""),
      }),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) {
      toastError(body, "Failed");
      return;
    }
    toast.success("Created.");
    setShowCreate(false);
    window.location.reload();
  }

  return (
    <>
      <div className="mt-md flex justify-end">
        <button
          onClick={() => setShowCreate((s) => !s)}
          className="bg-primary text-label-md text-on-primary inline-flex items-center gap-2 rounded-lg px-3 py-1.5 font-mono font-bold transition-all hover:-translate-y-px hover:shadow-[0_0_16px_rgba(255,177,196,0.5)] active:scale-95"
        >
          <span className="material-symbols-outlined text-[16px]">
            {showCreate ? "close" : "person_add"}
          </span>
          {showCreate ? "CANCEL" : "NEW USER"}
        </button>
      </div>
      {showCreate && (
        <form
          action={create}
          className="glass-panel mt-md grid grid-cols-1 gap-2 rounded-xl p-3 md:grid-cols-[1fr_1fr_120px_150px_auto]"
        >
          <input name="username" placeholder="username" className="admin-input" required />
          <input
            name="password"
            placeholder="password (12+)"
            type="password"
            minLength={12}
            className="admin-input"
            required
          />
          <select name="role" className="admin-input">
            <option value="USER">USER</option>
            <option value="ADMIN">ADMIN</option>
          </select>
          <select
            name="analyticsAudience"
            aria-label="Analytics audience"
            className="admin-input"
            required
            defaultValue=""
          >
            <option value="" disabled>
              Choose audience
            </option>
            <option value="INTERNAL">Internal</option>
            <option value="EXTERNAL">External</option>
            <option value="UNCLASSIFIED">Unclassified</option>
          </select>
          <button className="bg-primary text-label-sm text-on-primary inline-flex items-center gap-1 rounded-lg px-3 py-1.5 font-mono font-bold transition-all hover:-translate-y-px hover:shadow-[0_0_16px_rgba(255,177,196,0.5)] active:scale-95">
            <span className="material-symbols-outlined text-[14px]">check</span>
            CREATE
          </button>
          <style jsx>{`
            :global(.admin-input) {
              background-color: #0e0e0e;
              border: 1px solid rgba(92, 63, 70, 0.4);
              padding: 0.45rem 0.65rem;
              border-radius: 0.125rem;
              font-family: "JetBrains Mono", ui-monospace, monospace;
              font-size: 13px;
              color: #e5e2e1;
            }
            :global(.admin-input:focus) {
              outline: none;
              border-color: #ffb1c4;
              box-shadow: 0 0 0 1px #ffb1c4;
            }
          `}</style>
        </form>
      )}

      <div className="glass-panel mt-md overflow-x-auto rounded-xl">
        <div className="bg-surface-container/60 px-md text-label-sm text-on-surface-variant hidden grid-cols-[1.5fr_120px_150px_80px_80px_120px_1fr] gap-3 py-2.5 font-mono lg:grid">
          <span>USERNAME</span>
          <span>ROLE</span>
          <span>AUDIENCE</span>
          <span>ACTIVE</span>
          <span>LOCKED</span>
          <span>CREATED</span>
          <span>ACTIONS</span>
        </div>
        <div className="divide-outline-variant/10 divide-y">
          {users.map((u) => (
            <div
              key={u.id}
              className="px-md text-body-md hover:bg-surface-container-high/40 grid grid-cols-2 items-start gap-3 py-4 transition-colors lg:grid-cols-[1.5fr_120px_150px_80px_80px_120px_1fr] lg:items-center lg:py-2"
            >
              <span className="text-on-surface col-span-2 font-semibold [overflow-wrap:anywhere] lg:col-span-1 lg:truncate lg:font-normal">
                {u.username}
              </span>
              {/* A SANDBOX row is read-only: the select has no matching option,
                  so React would render it as USER and one interaction would
                  silently promote a throwaway account. The PATCH route refuses
                  it too. */}
              <div className={CELL}>
                <span className={CELL_LABEL}>ROLE</span>
                {u.role === "SANDBOX" ? (
                  <span className="text-label-sm border-tertiary/40 text-tertiary inline-flex w-fit rounded border px-1.5 py-0.5 font-mono">
                    SANDBOX
                  </span>
                ) : (
                  <select
                    value={u.role}
                    aria-label={`Role for ${u.username}`}
                    onChange={(e) =>
                      setPending({
                        user: u,
                        change: { role: e.target.value as "ADMIN" | "USER" },
                        trigger: e.currentTarget,
                      })
                    }
                    className={SELECT}
                  >
                    <option value="USER">USER</option>
                    <option value="ADMIN">ADMIN</option>
                  </select>
                )}
              </div>
              <div className={CELL}>
                <span className={CELL_LABEL}>AUDIENCE</span>
                {u.role === "SANDBOX" ? (
                  <span className="text-label-sm">Sandbox</span>
                ) : (
                  <select
                    value={u.analyticsAudience}
                    aria-label={`Analytics audience for ${u.username}`}
                    onChange={(e) => patch(u.id, { analyticsAudience: e.target.value })}
                    className={SELECT}
                  >
                    <option value="UNCLASSIFIED">Unclassified</option>
                    <option value="INTERNAL">Internal</option>
                    <option value="EXTERNAL">External</option>
                  </select>
                )}
              </div>
              <div className={CELL}>
                <span className={CELL_LABEL}>ACTIVE</span>
                <span
                  className={`text-label-sm inline-flex w-fit rounded border px-1.5 py-0.5 font-mono ${
                    u.isActive
                      ? "border-primary/30 bg-primary/10 text-primary"
                      : "border-outline-variant/40 text-on-surface-variant"
                  }`}
                >
                  {u.isActive ? "YES" : "NO"}
                </span>
              </div>
              <div className={CELL}>
                <span className={CELL_LABEL}>LOCKED</span>
                <span
                  className={`text-label-sm inline-flex w-fit rounded border px-1.5 py-0.5 font-mono ${
                    u.lockedUntil
                      ? "border-error/40 bg-error-container/30 text-error"
                      : "border-outline-variant/40 text-on-surface-variant"
                  }`}
                >
                  {u.lockedUntil ? "YES" : "NO"}
                </span>
              </div>
              <div className={CELL}>
                <span className={CELL_LABEL}>CREATED</span>
                <span className="text-label-sm text-on-surface-variant font-mono">
                  {new Date(u.createdAt).toLocaleDateString()}
                </span>
              </div>
              <div className="col-span-2 flex flex-wrap gap-1.5 lg:col-span-1">
                <button
                  onClick={(e) =>
                    u.isActive
                      ? setPending({
                          user: u,
                          change: { isActive: false },
                          trigger: e.currentTarget,
                        })
                      : void patch(u.id, { isActive: true })
                  }
                  className={ROW_BUTTON}
                >
                  {u.isActive ? "DEACTIVATE" : "ACTIVATE"}
                </button>
                {u.lockedUntil && (
                  <button onClick={() => patch(u.id, { unlock: true })} className={ROW_BUTTON}>
                    UNLOCK
                  </button>
                )}
                {/* Setting a password on a sandbox account would replace the
                    sentinel with a working credential — see lib/sandbox.ts. */}
                {u.role !== "SANDBOX" && u.hasPassword && (
                  <button
                    onClick={(e) => setResetting({ user: u, trigger: e.currentTarget })}
                    className={ROW_BUTTON}
                  >
                    RESET PW
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
      {pending && (
        <ConfirmUserChange
          title={"role" in pending.change ? "Change this user’s role?" : "Deactivate this user?"}
          confirmLabel={"role" in pending.change ? "Change role" : "Deactivate"}
          returnFocusTo={pending.trigger}
          onConfirm={() => saveConfirmed(pending.user.id, pending.change, OUTCOME_UNKNOWN)}
          onClose={() => setPending(null)}
        >
          {"role" in pending.change ? (
            <p>
              <strong className="text-on-surface font-medium">{pending.user.username}</strong> will
              change from {pending.user.role} to {pending.change.role}, and will be signed out
              everywhere{pending.user.id === currentUserId && ", including here"}.
            </p>
          ) : (
            <p>
              <strong className="text-on-surface font-medium">{pending.user.username}</strong> will
              be deactivated: signed out everywhere and unable to sign in until reactivated.
            </p>
          )}
        </ConfirmUserChange>
      )}
      {resetting && (
        <ResetUserPassword
          username={resetting.user.username}
          isSelf={resetting.user.id === currentUserId}
          returnFocusTo={resetting.trigger}
          onConfirm={(password) => resetPassword(resetting.user.id, password)}
          onClose={() => setResetting(null)}
        />
      )}
    </>
  );
}
