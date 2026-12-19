import { cookies } from "next/headers";
import Link from "next/link";
import { GOOGLE_PENDING_COOKIE, pendingGoogleSignup } from "@/lib/auth/google-signup";
import { env } from "@/lib/env";
import Logo from "@/components/app/logo";
import GoogleButton from "@/components/auth/google-button";
import GoogleSignupForm from "@/components/auth/google-signup-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Complete your signup · Paiflow" };

/** Where the Google callback sends an identity with no account (#1293). */
export default async function GoogleSignupPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string }>;
}) {
  const { from } = await searchParams;
  const available = env().GOOGLE_AUTH_ENABLED && env().ALLOW_GOOGLE_REGISTRATION;
  const authOrigin = new URL(env().AUTH_URL).origin;
  const pending = available
    ? await pendingGoogleSignup((await cookies()).get(GOOGLE_PENDING_COOKIE)?.value)
    : null;
  return (
    <main className="px-margin py-lg relative mx-auto flex min-h-screen w-full max-w-md flex-col justify-center">
      <Link href="/" className="inline-flex w-fit" aria-label="Paiflow home">
        <Logo size={24} />
      </Link>
      <p className="mt-lg text-label-sm text-on-surface-variant font-mono">/ AUTH · NEW USER</p>
      <h1 className="font-display text-on-surface mt-2 text-[40px] leading-[1.1] font-semibold tracking-[-0.02em]">
        Complete your signup.
      </h1>
      {!available ? (
        <p role="status" className="text-on-surface-variant mt-md">
          New Google registrations are currently closed. Ask your organizer for help.
        </p>
      ) : pending ? (
        <GoogleSignupForm
          codeRequired={env().GOOGLE_SIGNUP_REQUIRES_CODE}
          suggestedUsername={pending.suggestedUsername}
          from={from}
          authOrigin={authOrigin}
        />
      ) : (
        <>
          <p role="status" className="text-on-surface-variant mt-md">
            Your Google sign-in has expired or was already used. Continue with Google to create your
            account.
          </p>
          <GoogleButton from={from} authOrigin={authOrigin} />
        </>
      )}
      <Link href="/login" className="text-primary mt-6">
        Return to sign in
      </Link>
    </main>
  );
}
