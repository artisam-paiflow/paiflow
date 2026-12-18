-- One Google pick for a new account (#1293). The browser-held grant created
-- before the Google trip is replaced by a short-lived record of the identity
-- Google has just confirmed. Rows of either table live ten minutes and hold no
-- account data, so nothing is migrated: a sign-up in flight during the deploy
-- starts again with Continue with Google.
DROP TABLE "GoogleSignupIntent";

CREATE TABLE "GooglePendingSignup" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "providerAccountId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GooglePendingSignup_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GooglePendingSignup_tokenHash_key" ON "GooglePendingSignup"("tokenHash");
CREATE INDEX "GooglePendingSignup_expiresAt_idx" ON "GooglePendingSignup"("expiresAt");
CREATE INDEX "GooglePendingSignup_providerAccountId_idx" ON "GooglePendingSignup"("providerAccountId");
