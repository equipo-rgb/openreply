-- CreateEnum
CREATE TYPE "FlowTrigger" AS ENUM ('KEYWORD', 'FOLLOW');

-- CreateEnum
CREATE TYPE "FlowRunStatus" AS ENUM ('ACTIVE', 'WAITING', 'DONE', 'HUMAN', 'EXPIRED', 'FAILED');

-- CreateEnum
CREATE TYPE "FlowSendStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'UNCONFIRMED');

-- CreateTable
CREATE TABLE "Flow" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "trigger" "FlowTrigger" NOT NULL DEFAULT 'KEYWORD',
    "keywords" TEXT[],
    "wholeWordMatch" BOOLEAN NOT NULL DEFAULT true,
    "steps" JSONB NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Flow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FlowRun" (
    "id" TEXT NOT NULL,
    "flowId" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "contactName" TEXT,
    "steps" JSONB NOT NULL,
    "stepId" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "status" "FlowRunStatus" NOT NULL DEFAULT 'ACTIVE',
    "answers" JSONB NOT NULL DEFAULT '[]',
    "startedBy" TEXT NOT NULL,
    "lastInputId" TEXT NOT NULL,
    "handedOffAt" TIMESTAMP(3),
    "alertedAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FlowRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FlowSend" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "messageId" TEXT,
    "status" "FlowSendStatus" NOT NULL DEFAULT 'PENDING',
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FlowSend_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FlowContact" (
    "id" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "lastInboundAt" TIMESTAMP(3),
    "pausedUntil" TIMESTAMP(3),
    "optedOutAt" TIMESTAMP(3),
    "follows" BOOLEAN,
    "followCheckAt" TIMESTAMP(3),
    "followChecks" INTEGER NOT NULL DEFAULT 0,
    "welcomedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FlowContact_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Flow_workspaceId_idx" ON "Flow"("workspaceId");

-- CreateIndex
CREATE INDEX "Flow_instagramAccountId_isActive_idx" ON "Flow"("instagramAccountId", "isActive");

-- CreateIndex
CREATE INDEX "FlowRun_instagramAccountId_contactId_status_idx" ON "FlowRun"("instagramAccountId", "contactId", "status");

-- CreateIndex
CREATE INDEX "FlowRun_status_updatedAt_idx" ON "FlowRun"("status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "FlowRun_flowId_startedBy_key" ON "FlowRun"("flowId", "startedBy");

-- CreateIndex
CREATE INDEX "FlowSend_runId_idx" ON "FlowSend"("runId");

-- CreateIndex
CREATE INDEX "FlowSend_status_updatedAt_idx" ON "FlowSend"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "FlowContact_followCheckAt_idx" ON "FlowContact"("followCheckAt");

-- CreateIndex
CREATE UNIQUE INDEX "FlowContact_instagramAccountId_contactId_key" ON "FlowContact"("instagramAccountId", "contactId");

-- AddForeignKey
ALTER TABLE "Flow" ADD CONSTRAINT "Flow_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FlowRun" ADD CONSTRAINT "FlowRun_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "Flow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FlowRun" ADD CONSTRAINT "FlowRun_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FlowSend" ADD CONSTRAINT "FlowSend_runId_fkey" FOREIGN KEY ("runId") REFERENCES "FlowRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FlowContact" ADD CONSTRAINT "FlowContact_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

