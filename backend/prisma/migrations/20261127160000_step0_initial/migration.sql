-- CreateTable
CREATE TABLE `User` (
    `id` VARCHAR(191) NOT NULL,
    `email` VARCHAR(320) NOT NULL,
    `passwordHash` VARCHAR(255) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `User_email_key`(`email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CodaConnection` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `connectionType` ENUM('REST', 'MCP') NOT NULL,
    `encryptedToken` TEXT NOT NULL,
    `status` ENUM('ACTIVE', 'INVALID', 'REVOKED') NOT NULL DEFAULT 'ACTIVE',
    `lastValidatedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CodaConnection_userId_status_idx`(`userId`, `status`),
    UNIQUE INDEX `CodaConnection_userId_name_connectionType_key`(`userId`, `name`, `connectionType`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Document` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `restConnectionId` VARCHAR(191) NULL,
    `mcpConnectionId` VARCHAR(191) NULL,
    `codaDocumentId` VARCHAR(191) NOT NULL,
    `title` VARCHAR(512) NOT NULL,
    `sourceUrl` VARCHAR(2048) NOT NULL,
    `providerPreference` ENUM('AUTO', 'REST', 'MCP') NOT NULL DEFAULT 'AUTO',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `discoveredAt` DATETIME(3) NULL,

    INDEX `Document_userId_updatedAt_idx`(`userId`, `updatedAt`),
    UNIQUE INDEX `Document_userId_codaDocumentId_key`(`userId`, `codaDocumentId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocumentPage` (
    `id` VARCHAR(191) NOT NULL,
    `documentId` VARCHAR(191) NOT NULL,
    `codaPageId` VARCHAR(191) NOT NULL,
    `parentPageId` VARCHAR(191) NULL,
    `title` VARCHAR(512) NOT NULL,
    `ordinal` INTEGER NOT NULL,
    `provider` ENUM('REST', 'MCP') NOT NULL,
    `status` ENUM('PENDING', 'DISCOVERED', 'PROCESSING', 'COMPLETED', 'FAILED', 'UNSUPPORTED', 'CANCELLED') NOT NULL DEFAULT 'DISCOVERED',
    `rawSource` JSON NOT NULL,
    `fidelityWarnings` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `DocumentPage_documentId_parentPageId_ordinal_idx`(`documentId`, `parentPageId`, `ordinal`),
    INDEX `DocumentPage_documentId_status_idx`(`documentId`, `status`),
    UNIQUE INDEX `DocumentPage_documentId_codaPageId_key`(`documentId`, `codaPageId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocumentBlock` (
    `id` VARCHAR(191) NOT NULL,
    `pageId` VARCHAR(191) NOT NULL,
    `parentBlockId` VARCHAR(191) NULL,
    `codaBlockId` VARCHAR(191) NULL,
    `type` ENUM('PARAGRAPH', 'HEADING', 'LIST', 'CHECKLIST', 'CALLOUT', 'TABLE', 'IMAGE', 'ATTACHMENT', 'CODE', 'QUOTE', 'DIVIDER', 'EMBED', 'PAGE_REFERENCE', 'UNSUPPORTED') NOT NULL,
    `ordinal` INTEGER NOT NULL,
    `content` JSON NOT NULL,
    `rawSource` JSON NOT NULL,
    `provider` ENUM('REST', 'MCP') NOT NULL,
    `fidelityWarnings` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `DocumentBlock_pageId_ordinal_idx`(`pageId`, `ordinal`),
    INDEX `DocumentBlock_pageId_type_idx`(`pageId`, `type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocumentTable` (
    `id` VARCHAR(191) NOT NULL,
    `documentId` VARCHAR(191) NOT NULL,
    `pageId` VARCHAR(191) NOT NULL,
    `blockId` VARCHAR(191) NULL,
    `codaTableId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(512) NOT NULL,
    `ordinal` INTEGER NOT NULL,
    `provider` ENUM('REST', 'MCP') NOT NULL,
    `rawSchema` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `DocumentTable_blockId_key`(`blockId`),
    INDEX `DocumentTable_pageId_ordinal_idx`(`pageId`, `ordinal`),
    UNIQUE INDEX `DocumentTable_documentId_codaTableId_key`(`documentId`, `codaTableId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocumentTableColumn` (
    `id` VARCHAR(191) NOT NULL,
    `tableId` VARCHAR(191) NOT NULL,
    `codaColumnId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(512) NOT NULL,
    `ordinal` INTEGER NOT NULL,
    `valueType` VARCHAR(191) NULL,
    `format` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `DocumentTableColumn_tableId_ordinal_idx`(`tableId`, `ordinal`),
    UNIQUE INDEX `DocumentTableColumn_tableId_codaColumnId_key`(`tableId`, `codaColumnId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocumentTableRow` (
    `id` VARCHAR(191) NOT NULL,
    `tableId` VARCHAR(191) NOT NULL,
    `codaRowId` VARCHAR(191) NOT NULL,
    `ordinal` INTEGER NOT NULL,
    `values` JSON NOT NULL,
    `provider` ENUM('REST', 'MCP') NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `DocumentTableRow_tableId_ordinal_idx`(`tableId`, `ordinal`),
    UNIQUE INDEX `DocumentTableRow_tableId_codaRowId_key`(`tableId`, `codaRowId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocumentImage` (
    `id` VARCHAR(191) NOT NULL,
    `documentId` VARCHAR(191) NOT NULL,
    `pageId` VARCHAR(191) NOT NULL,
    `blockId` VARCHAR(191) NULL,
    `tableRowId` VARCHAR(191) NULL,
    `tableColumnId` VARCHAR(191) NULL,
    `codaAssetId` VARCHAR(191) NULL,
    `sourceKey` VARCHAR(191) NOT NULL,
    `fileName` VARCHAR(512) NOT NULL,
    `mimeType` VARCHAR(191) NULL,
    `fileSize` BIGINT NULL,
    `storagePath` VARCHAR(2048) NULL,
    `caption` TEXT NULL,
    `status` ENUM('PENDING', 'DISCOVERED', 'PROCESSING', 'COMPLETED', 'FAILED', 'UNSUPPORTED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
    `provider` ENUM('REST', 'MCP') NOT NULL,
    `rawSource` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `DocumentImage_documentId_status_idx`(`documentId`, `status`),
    INDEX `DocumentImage_pageId_idx`(`pageId`),
    UNIQUE INDEX `DocumentImage_documentId_sourceKey_key`(`documentId`, `sourceKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DocumentAttachment` (
    `id` VARCHAR(191) NOT NULL,
    `documentId` VARCHAR(191) NOT NULL,
    `pageId` VARCHAR(191) NOT NULL,
    `blockId` VARCHAR(191) NULL,
    `tableRowId` VARCHAR(191) NULL,
    `tableColumnId` VARCHAR(191) NULL,
    `codaAssetId` VARCHAR(191) NULL,
    `sourceKey` VARCHAR(191) NOT NULL,
    `fileName` VARCHAR(512) NOT NULL,
    `mimeType` VARCHAR(191) NULL,
    `fileSize` BIGINT NULL,
    `storagePath` VARCHAR(2048) NULL,
    `status` ENUM('PENDING', 'DISCOVERED', 'PROCESSING', 'COMPLETED', 'FAILED', 'UNSUPPORTED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
    `provider` ENUM('REST', 'MCP') NOT NULL,
    `rawSource` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `DocumentAttachment_documentId_status_idx`(`documentId`, `status`),
    INDEX `DocumentAttachment_pageId_idx`(`pageId`),
    UNIQUE INDEX `DocumentAttachment_documentId_sourceKey_key`(`documentId`, `sourceKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ExtractionManifest` (
    `id` VARCHAR(191) NOT NULL,
    `documentId` VARCHAR(191) NOT NULL,
    `status` ENUM('PENDING', 'DISCOVERED', 'PROCESSING', 'COMPLETED', 'FAILED', 'UNSUPPORTED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
    `totalPages` INTEGER NOT NULL DEFAULT 0,
    `totalTables` INTEGER NOT NULL DEFAULT 0,
    `totalRows` INTEGER NOT NULL DEFAULT 0,
    `totalImages` INTEGER NOT NULL DEFAULT 0,
    `totalAttachments` INTEGER NOT NULL DEFAULT 0,
    `completedItems` INTEGER NOT NULL DEFAULT 0,
    `failedItems` INTEGER NOT NULL DEFAULT 0,
    `unsupportedItems` INTEGER NOT NULL DEFAULT 0,
    `pendingItems` INTEGER NOT NULL DEFAULT 0,
    `discoveredAt` DATETIME(3) NULL,
    `completedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `ExtractionManifest_documentId_key`(`documentId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ExtractionJob` (
    `id` VARCHAR(191) NOT NULL,
    `documentId` VARCHAR(191) NOT NULL,
    `providerPreference` ENUM('AUTO', 'REST', 'MCP') NOT NULL DEFAULT 'AUTO',
    `status` ENUM('PENDING', 'DISCOVERED', 'PROCESSING', 'COMPLETED', 'FAILED', 'UNSUPPORTED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
    `startedAt` DATETIME(3) NULL,
    `completedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `ExtractionJob_documentId_status_idx`(`documentId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `QueueJob` (
    `id` VARCHAR(191) NOT NULL,
    `extractionJobId` VARCHAR(191) NULL,
    `exportJobId` VARCHAR(191) NULL,
    `type` ENUM('DOCUMENT_DISCOVERY', 'PAGE_EXTRACTION', 'TABLE_EXTRACTION', 'IMAGE_PROCESSING', 'ATTACHMENT_DOWNLOAD', 'PDF_GENERATION', 'PDF_VALIDATION', 'PDF_MERGING', 'FILE_CLEANUP') NOT NULL,
    `status` ENUM('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
    `payload` JSON NOT NULL,
    `progress` JSON NULL,
    `idempotencyKey` VARCHAR(255) NOT NULL,
    `attemptCount` INTEGER NOT NULL DEFAULT 0,
    `maxAttempts` INTEGER NOT NULL DEFAULT 5,
    `availableAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `leaseOwner` VARCHAR(191) NULL,
    `leaseToken` VARCHAR(191) NULL,
    `leaseExpiresAt` DATETIME(3) NULL,
    `heartbeatAt` DATETIME(3) NULL,
    `startedAt` DATETIME(3) NULL,
    `completedAt` DATETIME(3) NULL,
    `cancelledAt` DATETIME(3) NULL,
    `lastError` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `QueueJob_idempotencyKey_key`(`idempotencyKey`),
    INDEX `QueueJob_status_availableAt_createdAt_idx`(`status`, `availableAt`, `createdAt`),
    INDEX `QueueJob_status_leaseExpiresAt_idx`(`status`, `leaseExpiresAt`),
    INDEX `QueueJob_extractionJobId_idx`(`extractionJobId`),
    INDEX `QueueJob_exportJobId_idx`(`exportJobId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ExportJob` (
    `id` VARCHAR(191) NOT NULL,
    `documentId` VARCHAR(191) NOT NULL,
    `status` ENUM('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'NEEDS_REVIEW', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
    `settings` JSON NOT NULL,
    `pageCount` INTEGER NULL,
    `fileSize` BIGINT NULL,
    `validationResult` JSON NULL,
    `errorMessage` TEXT NULL,
    `startedAt` DATETIME(3) NULL,
    `completedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `ExportJob_documentId_status_createdAt_idx`(`documentId`, `status`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ExportFile` (
    `id` VARCHAR(191) NOT NULL,
    `exportJobId` VARCHAR(191) NOT NULL,
    `fileName` VARCHAR(512) NOT NULL,
    `mimeType` VARCHAR(191) NOT NULL,
    `fileSize` BIGINT NOT NULL,
    `storagePath` VARCHAR(2048) NOT NULL,
    `pageCount` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ExportFile_exportJobId_idx`(`exportJobId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ProcessingLog` (
    `id` VARCHAR(191) NOT NULL,
    `documentId` VARCHAR(191) NULL,
    `extractionJobId` VARCHAR(191) NULL,
    `exportJobId` VARCHAR(191) NULL,
    `level` ENUM('DEBUG', 'INFO', 'WARN', 'ERROR') NOT NULL DEFAULT 'INFO',
    `stage` VARCHAR(191) NULL,
    `message` TEXT NOT NULL,
    `details` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ProcessingLog_documentId_createdAt_idx`(`documentId`, `createdAt`),
    INDEX `ProcessingLog_extractionJobId_createdAt_idx`(`extractionJobId`, `createdAt`),
    INDEX `ProcessingLog_exportJobId_createdAt_idx`(`exportJobId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `JobAttempt` (
    `id` VARCHAR(191) NOT NULL,
    `queueJobId` VARCHAR(191) NOT NULL,
    `attemptNumber` INTEGER NOT NULL,
    `status` ENUM('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED') NOT NULL,
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completedAt` DATETIME(3) NULL,
    `errorMessage` TEXT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `JobAttempt_queueJobId_status_idx`(`queueJobId`, `status`),
    UNIQUE INDEX `JobAttempt_queueJobId_attemptNumber_key`(`queueJobId`, `attemptNumber`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CodaConnection` ADD CONSTRAINT `CodaConnection_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Document` ADD CONSTRAINT `Document_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Document` ADD CONSTRAINT `Document_restConnectionId_fkey` FOREIGN KEY (`restConnectionId`) REFERENCES `CodaConnection`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Document` ADD CONSTRAINT `Document_mcpConnectionId_fkey` FOREIGN KEY (`mcpConnectionId`) REFERENCES `CodaConnection`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentPage` ADD CONSTRAINT `DocumentPage_documentId_fkey` FOREIGN KEY (`documentId`) REFERENCES `Document`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentPage` ADD CONSTRAINT `DocumentPage_parentPageId_fkey` FOREIGN KEY (`parentPageId`) REFERENCES `DocumentPage`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentBlock` ADD CONSTRAINT `DocumentBlock_pageId_fkey` FOREIGN KEY (`pageId`) REFERENCES `DocumentPage`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentBlock` ADD CONSTRAINT `DocumentBlock_parentBlockId_fkey` FOREIGN KEY (`parentBlockId`) REFERENCES `DocumentBlock`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentTable` ADD CONSTRAINT `DocumentTable_documentId_fkey` FOREIGN KEY (`documentId`) REFERENCES `Document`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentTable` ADD CONSTRAINT `DocumentTable_pageId_fkey` FOREIGN KEY (`pageId`) REFERENCES `DocumentPage`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentTable` ADD CONSTRAINT `DocumentTable_blockId_fkey` FOREIGN KEY (`blockId`) REFERENCES `DocumentBlock`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentTableColumn` ADD CONSTRAINT `DocumentTableColumn_tableId_fkey` FOREIGN KEY (`tableId`) REFERENCES `DocumentTable`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentTableRow` ADD CONSTRAINT `DocumentTableRow_tableId_fkey` FOREIGN KEY (`tableId`) REFERENCES `DocumentTable`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentImage` ADD CONSTRAINT `DocumentImage_documentId_fkey` FOREIGN KEY (`documentId`) REFERENCES `Document`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentImage` ADD CONSTRAINT `DocumentImage_pageId_fkey` FOREIGN KEY (`pageId`) REFERENCES `DocumentPage`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentImage` ADD CONSTRAINT `DocumentImage_blockId_fkey` FOREIGN KEY (`blockId`) REFERENCES `DocumentBlock`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentImage` ADD CONSTRAINT `DocumentImage_tableRowId_fkey` FOREIGN KEY (`tableRowId`) REFERENCES `DocumentTableRow`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentImage` ADD CONSTRAINT `DocumentImage_tableColumnId_fkey` FOREIGN KEY (`tableColumnId`) REFERENCES `DocumentTableColumn`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentAttachment` ADD CONSTRAINT `DocumentAttachment_documentId_fkey` FOREIGN KEY (`documentId`) REFERENCES `Document`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentAttachment` ADD CONSTRAINT `DocumentAttachment_pageId_fkey` FOREIGN KEY (`pageId`) REFERENCES `DocumentPage`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentAttachment` ADD CONSTRAINT `DocumentAttachment_blockId_fkey` FOREIGN KEY (`blockId`) REFERENCES `DocumentBlock`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentAttachment` ADD CONSTRAINT `DocumentAttachment_tableRowId_fkey` FOREIGN KEY (`tableRowId`) REFERENCES `DocumentTableRow`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DocumentAttachment` ADD CONSTRAINT `DocumentAttachment_tableColumnId_fkey` FOREIGN KEY (`tableColumnId`) REFERENCES `DocumentTableColumn`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ExtractionManifest` ADD CONSTRAINT `ExtractionManifest_documentId_fkey` FOREIGN KEY (`documentId`) REFERENCES `Document`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ExtractionJob` ADD CONSTRAINT `ExtractionJob_documentId_fkey` FOREIGN KEY (`documentId`) REFERENCES `Document`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `QueueJob` ADD CONSTRAINT `QueueJob_extractionJobId_fkey` FOREIGN KEY (`extractionJobId`) REFERENCES `ExtractionJob`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `QueueJob` ADD CONSTRAINT `QueueJob_exportJobId_fkey` FOREIGN KEY (`exportJobId`) REFERENCES `ExportJob`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ExportJob` ADD CONSTRAINT `ExportJob_documentId_fkey` FOREIGN KEY (`documentId`) REFERENCES `Document`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ExportFile` ADD CONSTRAINT `ExportFile_exportJobId_fkey` FOREIGN KEY (`exportJobId`) REFERENCES `ExportJob`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProcessingLog` ADD CONSTRAINT `ProcessingLog_documentId_fkey` FOREIGN KEY (`documentId`) REFERENCES `Document`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProcessingLog` ADD CONSTRAINT `ProcessingLog_extractionJobId_fkey` FOREIGN KEY (`extractionJobId`) REFERENCES `ExtractionJob`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProcessingLog` ADD CONSTRAINT `ProcessingLog_exportJobId_fkey` FOREIGN KEY (`exportJobId`) REFERENCES `ExportJob`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `JobAttempt` ADD CONSTRAINT `JobAttempt_queueJobId_fkey` FOREIGN KEY (`queueJobId`) REFERENCES `QueueJob`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
