-- AlterEnum
ALTER TYPE "FlowTrigger" ADD VALUE 'RESOURCE';
ALTER TYPE "FlowTrigger" ADD VALUE 'STORY';

-- AlterTable
ALTER TABLE "Flow" ADD COLUMN     "campaignIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "matchAll" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "startDelayMinutes" INTEGER NOT NULL DEFAULT 2;

-- AlterTable
ALTER TABLE "FlowRun" ADD COLUMN     "opening" TEXT;

-- CreateTable
CREATE TABLE "FlowAudio" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "seconds" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FlowAudio_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FlowAudio_workspaceId_idx" ON "FlowAudio"("workspaceId");

-- AddForeignKey
ALTER TABLE "FlowAudio" ADD CONSTRAINT "FlowAudio_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
