-- AlterTable
ALTER TABLE `QueueJob` ADD COLUMN `settlementDeliveredAt` DATETIME(3) NULL,
    ADD COLUMN `settlementLeaseExpiresAt` DATETIME(3) NULL,
    ADD COLUMN `settlementLeaseOwner` VARCHAR(191) NULL,
    ADD COLUMN `settlementLeaseToken` VARCHAR(191) NULL,
    ADD COLUMN `settlementOutcome` JSON NULL;

-- CreateIndex
CREATE INDEX `QueueJob_status_settlementDeliveredAt_settlementLeaseExpires_idx` ON `QueueJob`(`status`, `settlementDeliveredAt`, `settlementLeaseExpiresAt`);
