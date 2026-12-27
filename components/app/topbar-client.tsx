"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { signOut, useSession } from "next-auth/react";
import { usePathname } from "next/navigation";
import { forgetSavedWallets } from "@/components/deploy/saved-wallet";
import Logo from "./logo";

const nav: { href: string; label: string; icon: string }[] = [
  { href: "/dashboard", label: "Flows", icon: "account_tree" },
];

const accountItems: { href: string; label: string; icon: string }[] = [
  { href: "/account", label: "Profile", icon: "person" },
  { href: "/account/address-book", label: "Address Book", icon: "contacts" },
  { href: "/account/developer", label: "Developer API", icon: "key" },
  { href: "/flow-templates", label: "Private templates", icon: "library_books" },
];

export default function TopbarClient({
  username,
  privateTemplates,
}: {
  username: string;
  /** `FEATURE_PRIVATE_TEMPLATES_UI_ENABLED`, read on the server by `topbar.tsx`. */
  privateTemplates: boolean;
}) {
  const pathname = usePathname();
  const { data: session } = useSession();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const role = (session?.user as { role?: string } | undefined)?.role;
  const isAdmin = role === "ADMIN";
  // Sandbox sessions are disposable and have no account surface to manage;
  // middleware blocks those routes, so don't offer them.
  const isSandbox = role === "SANDBOX";

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    function onClick(e: MouseEvent) {
      if (!menuRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open]);

  return (
    <header className="glass-panel-nav sticky top-0 z-40 h-16">
      <div className="flex h-full w-full items-center justify-between px-4">
        <div className="gap-lg flex items-center">
          <Link
            href="/dashboard"
            data-analytics-control="nav-flows"
            className="flex items-center"
            aria-label="Paiflow dashboard"
          >
            <Logo size={22} />
          </Link>
          <nav className="hidden items-center gap-1 md:flex">
            {nav.map((item) => {
              const active = pathname?.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  data-analytics-control="nav-flows"
                  className={`text-label-md inline-flex items-center gap-2 rounded-lg px-3 py-1.5 font-mono transition-colors ${
                    active
                      ? "bg-surface-container-high/60 text-primary"
                      : "text-on-surface-variant hover:bg-surface-container-high/40 hover:text-on-surface"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`material-symbols-outlined text-[16px] ${active ? "filled" : ""}`}
                  >
                    {item.icon}
                  </span>
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          <div className="relative" ref={menuRef}>
            {/* aria-label replaces the descendant text, so the SANDBOX badge
                inside the button is only announced if it is named here too. */}
            <button
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              aria-haspopup="true"
              aria-label={isSandbox ? `${username} (SANDBOX)` : username}
              className="border-outline-variant/30 bg-surface-container-low/60 text-label-sm text-on-surface-variant hover:border-primary/40 hover:text-on-surface inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 font-mono transition-colors"
            >
              <span aria-hidden="true" className="material-symbols-outlined text-[14px]">
                person
              </span>
              <span className="hidden sm:inline">{username}</span>
              {isSandbox && (
                <span className="border-tertiary/40 text-tertiary rounded border px-1.5 py-0.5 text-[10px] leading-none">
                  SANDBOX
                </span>
              )}
              <span aria-hidden="true" className="material-symbols-outlined text-[14px]">
                {open ? "expand_less" : "expand_more"}
              </span>
            </button>

            {open && (
              <div className="glass-panel absolute right-0 mt-2 w-56 overflow-hidden rounded-xl border p-1 shadow-[0_8px_24px_-4px_rgba(0,0,0,0.6)]">
                {(isSandbox
                  ? []
                  : accountItems.filter(
                      (item) => privateTemplates || item.href !== "/flow-templates",
                    )
                ).map((item) => {
                  const active = pathname === item.href || pathname?.startsWith(`${item.href}/`);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setOpen(false)}
                      className={`text-label-sm inline-flex items-center gap-2 rounded-lg px-3 py-2 font-mono transition-colors ${
                        active
                          ? "bg-surface-container-high/60 text-primary"
                          : "text-on-surface hover:bg-surface-container-high/40"
                      }`}
                    >
                      <span aria-hidden="true" className="material-symbols-outlined text-[16px]">
                        {item.icon}
                      </span>
                      {item.label}
                    </Link>
                  );
                })}
                {isAdmin && (
                  <>
                    <Link
                      href="/admin"
                      onClick={() => setOpen(false)}
                      className={`text-label-sm inline-flex items-center gap-2 rounded-lg px-3 py-2 font-mono transition-colors ${
                        pathname?.startsWith("/admin")
                          ? "bg-surface-container-high/60 text-primary"
                          : "text-on-surface hover:bg-surface-container-high/40"
                      }`}
                    >
                      <span aria-hidden="true" className="material-symbols-outlined text-[16px]">
                        admin_panel_settings
                      </span>
                      ADMIN
                    </Link>
                    <div className="border-outline-variant/20 my-1 border-t" />
                  </>
                )}
                {!isAdmin && <div className="border-outline-variant/20 my-1 border-t" />}
                <button
                  onClick={async () => {
                    // `redirect: false` and navigate ourselves, the same way
                    // every signIn() call site here does. Letting next-auth pick
                    // the destination sent people to http://localhost:8080:
                    // it resolves the callbackUrl server-side against an origin
                    // Auth.js derives from the request, and Railway's gateway
                    // replaces Host with the container's own address. A bare
                    // path is resolved by the browser against the host the
                    // visitor is actually on, which is the only thing that is
                    // right for both hostnames this service answers on.
                    forgetSavedWallets();
                    await signOut({ redirect: false });
                    window.location.href = "/";
                  }}
                  className="text-label-sm text-error hover:bg-error-container/30 inline-flex w-full items-center gap-2 rounded-lg px-3 py-2 font-mono transition-colors"
                >
                  <span aria-hidden="true" className="material-symbols-outlined text-[16px]">
                    logout
                  </span>
                  SIGN OUT
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
