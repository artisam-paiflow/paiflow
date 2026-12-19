-- AlterTable
ALTER TABLE "GoogleSignupIntent" ALTER COLUMN "codeId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "walletSignedOnly" BOOLEAN NOT NULL DEFAULT false;
