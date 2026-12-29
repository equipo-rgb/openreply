-- Only adds columns: the version before ignores them.
ALTER TABLE "AiSettings" ADD COLUMN "openrouterKey" TEXT;
ALTER TABLE "AiUsage" ADD COLUMN "reads" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AiUsage" ADD COLUMN "readMicros" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AiUsage" ADD COLUMN "settled" INTEGER NOT NULL DEFAULT 0;
