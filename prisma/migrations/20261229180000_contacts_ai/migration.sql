-- CreateEnum
CREATE TYPE "AiTurnStatus" AS ENUM ('WAITING', 'THINKING', 'REVIEW', 'APPROVED', 'SENT', 'SILENT', 'REPLACED', 'DISCARDED');

-- AlterTable
ALTER TABLE "FlowSend" ADD COLUMN     "text" TEXT;

-- AlterTable
ALTER TABLE "FlowContact" ADD COLUMN     "note" TEXT,
ADD COLUMN     "tags" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "AiSettings" (
    "instagramAccountId" TEXT NOT NULL,
    "claudeRuleId" TEXT,
    "claudeOrganizationId" TEXT,
    "claudeWorkspaceId" TEXT,
    "model" TEXT NOT NULL DEFAULT 'claude-sonnet-5-6',
    "autoSend" BOOLEAN NOT NULL DEFAULT false,
    "about" TEXT NOT NULL DEFAULT '',
    "faq" TEXT NOT NULL DEFAULT '',
    "voice" TEXT NOT NULL DEFAULT '',
    "never" TEXT NOT NULL DEFAULT '',
    "intro" TEXT NOT NULL DEFAULT '',
    "minDelaySeconds" INTEGER NOT NULL DEFAULT 45,
    "maxDelaySeconds" INTEGER NOT NULL DEFAULT 150,
    "maxPerPersonDay" INTEGER NOT NULL DEFAULT 12,
    "dailyBudgetCents" INTEGER NOT NULL DEFAULT 100,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiSettings_pkey" PRIMARY KEY ("instagramAccountId")
);

-- CreateTable
CREATE TABLE "AiIdentity" (
    "id" TEXT NOT NULL,
    "kid" TEXT NOT NULL,
    "privateKey" TEXT NOT NULL,
    "publicJwk" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiIdentity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiUsage" (
    "instagramAccountId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "costMicros" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AiUsage_pkey" PRIMARY KEY ("instagramAccountId","day")
);

-- CreateTable
CREATE TABLE "AiTurn" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "stepId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "said" JSONB NOT NULL DEFAULT '[]',
    "dueAt" TIMESTAMP(3) NOT NULL,
    "status" "AiTurnStatus" NOT NULL DEFAULT 'WAITING',
    "action" TEXT,
    "exit" INTEGER,
    "reply" TEXT,
    "learned" JSONB NOT NULL DEFAULT '[]',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "reason" TEXT,
    "warning" TEXT,
    "alertedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiTurn_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiTurn_runId_createdAt_idx" ON "AiTurn"("runId", "createdAt");

-- CreateIndex
CREATE INDEX "AiTurn_status_dueAt_idx" ON "AiTurn"("status", "dueAt");

-- CreateIndex
CREATE INDEX "AiTurn_instagramAccountId_contactId_idx" ON "AiTurn"("instagramAccountId", "contactId");

-- AddForeignKey
ALTER TABLE "AiSettings" ADD CONSTRAINT "AiSettings_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiUsage" ADD CONSTRAINT "AiUsage_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTurn" ADD CONSTRAINT "AiTurn_runId_fkey" FOREIGN KEY ("runId") REFERENCES "FlowRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

