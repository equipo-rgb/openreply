-- CreateEnum
CREATE TYPE "Interest" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- AlterTable
ALTER TABLE "FlowContact" ADD COLUMN     "aiInterest" "Interest",
ADD COLUMN     "aiInterestAt" TIMESTAMP(3),
ADD COLUMN     "aiInterestWhy" TEXT,
ADD COLUMN     "handAt" TIMESTAMP(3),
ADD COLUMN     "interest" "Interest";

-- AlterTable
ALTER TABLE "FlowRun" ADD COLUMN     "nudgedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "FlowLink" (
    "id" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "runId" TEXT,
    "stepId" TEXT NOT NULL,
    "button" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "opens" INTEGER NOT NULL DEFAULT 0,
    "openedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FlowLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OpenQuestion" (
    "id" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "contactName" TEXT,
    "text" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OpenQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FlowLink_instagramAccountId_contactId_idx" ON "FlowLink"("instagramAccountId", "contactId");

-- CreateIndex
CREATE UNIQUE INDEX "FlowLink_runId_stepId_button_key" ON "FlowLink"("runId", "stepId", "button");

-- CreateIndex
CREATE INDEX "OpenQuestion_instagramAccountId_closedAt_createdAt_idx" ON "OpenQuestion"("instagramAccountId", "closedAt", "createdAt");

-- AddForeignKey
ALTER TABLE "FlowLink" ADD CONSTRAINT "FlowLink_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FlowLink" ADD CONSTRAINT "FlowLink_runId_fkey" FOREIGN KEY ("runId") REFERENCES "FlowRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpenQuestion" ADD CONSTRAINT "OpenQuestion_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
