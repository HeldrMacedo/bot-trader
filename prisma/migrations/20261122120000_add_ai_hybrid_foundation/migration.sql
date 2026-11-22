-- CreateTable
CREATE TABLE `UserAiSettings` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` INTEGER NOT NULL,
    `config` JSON NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `activeUnlockedAt` DATETIME(3) NULL,
    `activeUnlockedBy` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `UserAiSettings_userId_key`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `UserAiCredential` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` INTEGER NOT NULL,
    `provider` VARCHAR(20) NOT NULL,
    `ciphertext` TEXT NOT NULL,
    `iv` VARCHAR(32) NOT NULL,
    `authTag` VARCHAR(32) NOT NULL,
    `keyVersion` INTEGER NOT NULL DEFAULT 1,
    `last4` VARCHAR(4) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `UserAiCredential_userId_provider_key`(`userId`, `provider`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `UserCreditBalance` (
    `userId` INTEGER NOT NULL,
    `balanceMilli` BIGINT NOT NULL DEFAULT 0,
    `blocked` BOOLEAN NOT NULL DEFAULT false,
    `auditFlag` BOOLEAN NOT NULL DEFAULT false,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CreditLedger` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` INTEGER NOT NULL,
    `deltaMilli` BIGINT NOT NULL,
    `kind` VARCHAR(20) NOT NULL,
    `reference` VARCHAR(64) NULL,
    `feature` VARCHAR(32) NULL,
    `balanceAfterMilli` BIGINT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `CreditLedger_userId_createdAt_idx`(`userId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AiPricing` (
    `feature` VARCHAR(32) NOT NULL,
    `priceMilli` INTEGER NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`feature`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AiSession` (
    `id` VARCHAR(36) NOT NULL,
    `userId` INTEGER NOT NULL,
    `mode` VARCHAR(10) NOT NULL,
    `accessSource` VARCHAR(20) NOT NULL,
    `jevModel` VARCHAR(20) NOT NULL,
    `isPaper` BOOLEAN NOT NULL,
    `jevCalls` INTEGER NOT NULL DEFAULT 0,
    `llmCalls` INTEGER NOT NULL DEFAULT 0,
    `spentMilli` BIGINT NOT NULL DEFAULT 0,
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `endedAt` DATETIME(3) NULL,
    `endReason` VARCHAR(20) NULL,

    INDEX `AiSession_userId_startedAt_idx`(`userId`, `startedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `AiDecisionLog` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` INTEGER NOT NULL,
    `sessionId` VARCHAR(36) NOT NULL,
    `kind` VARCHAR(20) NOT NULL,
    `mode` VARCHAR(10) NOT NULL,
    `questionsVersion` VARCHAR(10) NOT NULL,
    `model` VARCHAR(20) NOT NULL,
    `stateSummary` JSON NOT NULL,
    `answers` JSON NOT NULL,
    `action` VARCHAR(20) NOT NULL,
    `latencyMs` INTEGER NOT NULL,
    `contractId` VARCHAR(32) NULL,
    `realOutcome` VARCHAR(10) NULL,
    `hypotheticalOutcome` VARCHAR(10) NULL,
    `stake` DOUBLE NULL,
    `payout` DOUBLE NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `AiDecisionLog_userId_createdAt_idx`(`userId`, `createdAt`),
    INDEX `AiDecisionLog_sessionId_idx`(`sessionId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `UserAiSettings` ADD CONSTRAINT `UserAiSettings_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `UserAiCredential` ADD CONSTRAINT `UserAiCredential_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `UserCreditBalance` ADD CONSTRAINT `UserCreditBalance_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CreditLedger` ADD CONSTRAINT `CreditLedger_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AiSession` ADD CONSTRAINT `AiSession_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AiDecisionLog` ADD CONSTRAINT `AiDecisionLog_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

