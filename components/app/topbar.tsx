import { privateTemplatesUiEnabled } from "@/lib/features";
import TopbarClient from "@/components/app/topbar-client";

/** Reads the server-side UI switches the menu needs, then renders the client top bar. */
export default function Topbar({ username }: { username: string }) {
  return <TopbarClient username={username} privateTemplates={privateTemplatesUiEnabled()} />;
}
