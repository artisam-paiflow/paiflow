import { notFound } from "next/navigation";
import { requirePageSession } from "@/lib/auth";
import { privateTemplatesUiEnabled } from "@/lib/features";
import Topbar from "@/components/app/topbar";
import DeveloperTokenPanel from "@/components/developer/token-panel";

export const dynamic = "force-dynamic";
export const metadata = { title: "Developer API · Paiflow" };

export default async function DeveloperPage() {
  const user = await requirePageSession();
  if (user.role === "SANDBOX") notFound();
  const privateTemplates = privateTemplatesUiEnabled();
  return (
    <>
      <Topbar username={user.username} />
      <main className="px-margin py-lg mx-auto max-w-6xl">
        <a
          href="/account"
          className="text-on-surface-variant hover:text-on-surface inline-flex min-h-11 items-center font-mono text-sm"
        >
          ← Account / Developer API
        </a>
        <h1 className="font-display text-on-surface mt-2 text-4xl font-semibold">Developer API</h1>
        {privateTemplates ? (
          <a
            className="text-primary mt-3 inline-flex min-h-11 items-center underline"
            href="/flow-templates"
          >
            Manage private templates and create instances
          </a>
        ) : null}
        <DeveloperTokenPanel privateTemplates={privateTemplates} />
      </main>
    </>
  );
}
