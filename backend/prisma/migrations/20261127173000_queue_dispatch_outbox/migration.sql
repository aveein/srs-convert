-- AlterTable
ALTER TABLE `QueueJob` ADD COLUMN `dispatchNotifiedAt` DATETIME(3) NULL;

-- CreateIndex
CREATE INDEX `QueueJob_status_dispatchNotifiedAt_availableAt_idx` ON `QueueJob`(`status`, `dispatchNotifiedAt`, `availableAt`);
