-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('OPEN', 'WRITING', 'READY', 'FAILED');

-- CreateTable
CREATE TABLE "LeadForm" (
    "id" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "content" JSONB NOT NULL,
    "playbook" TEXT NOT NULL DEFAULT '',
    "model" TEXT NOT NULL DEFAULT 'claude-sonnet-5-6',
    "effort" TEXT NOT NULL DEFAULT 'high',
    "plansPerDay" INTEGER NOT NULL DEFAULT 25,
    "calendarSecret" TEXT,
    "webhookUrl" TEXT,
    "webhookSecret" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeadForm_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadResponse" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "contactId" TEXT,
    "contactName" TEXT,
    "content" JSONB NOT NULL,
    "answers" JSONB NOT NULL DEFAULT '{}',
    "status" "LeadStatus" NOT NULL DEFAULT 'OPEN',
    "fits" BOOLEAN,
    "plan" JSONB,
    "problem" TEXT,
    "tries" INTEGER NOT NULL DEFAULT 0,
    "acceptedAt" TIMESTAMP(3),
    "acceptedText" TEXT,
    "marketing" BOOLEAN NOT NULL DEFAULT false,
    "startedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "readyAt" TIMESTAMP(3),
    "readAt" TIMESTAMP(3),
    "bookingId" TEXT,
    "bookedFor" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "sharedAt" TIMESTAMP(3),
    "sharedAs" TEXT,
    "alertedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeadResponse_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LeadForm_instagramAccountId_name_key" ON "LeadForm"("instagramAccountId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "LeadResponse_token_key" ON "LeadResponse"("token");

-- CreateIndex
CREATE INDEX "LeadResponse_instagramAccountId_contactId_idx" ON "LeadResponse"("instagramAccountId", "contactId");

-- CreateIndex
CREATE INDEX "LeadResponse_status_updatedAt_idx" ON "LeadResponse"("status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "LeadResponse_formId_contactId_key" ON "LeadResponse"("formId", "contactId");

-- AddForeignKey
ALTER TABLE "LeadForm" ADD CONSTRAINT "LeadForm_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadResponse" ADD CONSTRAINT "LeadResponse_formId_fkey" FOREIGN KEY ("formId") REFERENCES "LeadForm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadResponse" ADD CONSTRAINT "LeadResponse_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
