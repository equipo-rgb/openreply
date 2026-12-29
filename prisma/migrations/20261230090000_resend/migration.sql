-- AlterTable
ALTER TABLE "AiSettings" ADD COLUMN     "resend" BOOLEAN NOT NULL DEFAULT false;

-- CreateEnum
CREATE TYPE "ResendStatus" AS ENUM ('WAITING', 'ASKED', 'SENT', 'PERSON', 'PASSED', 'CLOSED');

-- CreateTable
CREATE TABLE "Resend" (
    "id" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "contactName" TEXT,
    "said" JSONB NOT NULL DEFAULT '[]',
    "status" "ResendStatus" NOT NULL DEFAULT 'WAITING',
    "asked" BOOLEAN NOT NULL DEFAULT false,
    "automationId" TEXT,
    "reason" TEXT,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "alertedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Resend_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Resend_instagramAccountId_contactId_createdAt_idx" ON "Resend"("instagramAccountId", "contactId", "createdAt");

-- CreateIndex
CREATE INDEX "Resend_status_dueAt_idx" ON "Resend"("status", "dueAt");

-- AddForeignKey
ALTER TABLE "Resend" ADD CONSTRAINT "Resend_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Resend" ADD CONSTRAINT "Resend_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "Automation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
