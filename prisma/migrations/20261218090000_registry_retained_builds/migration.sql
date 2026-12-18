-- #1307: keep a replaced contract build registered alongside the active one.
-- `active` is TRUE on the build new deployments and new publications use and NULL
-- on a retained build. Postgres treats NULLs as distinct, so the unique index on
-- (kind, network, active) allows one active row per kind and network and any
-- number of retained rows. FALSE is refused: it would occupy a second slot.
-- Existing rows all become active (column default), so behaviour is unchanged.
BEGIN;

-- DropIndex
DROP INDEX "ContractTemplate_kind_network_key";

-- AlterTable
ALTER TABLE "ContractTemplate" ADD COLUMN "active" BOOLEAN DEFAULT true;
ALTER TABLE "ContractTemplate" ADD CONSTRAINT "ContractTemplate_active_check" CHECK ("active" IS NULL OR "active");

-- CreateIndex
CREATE UNIQUE INDEX "ContractTemplate_kind_network_active_key" ON "ContractTemplate"("kind", "network", "active");

-- CreateIndex
CREATE UNIQUE INDEX "ContractTemplate_kind_network_wasmHash_key" ON "ContractTemplate"("kind", "network", "wasmHash");

COMMIT;
