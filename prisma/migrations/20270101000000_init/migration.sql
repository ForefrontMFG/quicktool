-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "ComponentKind" AS ENUM ('HOLDER', 'COLLET', 'EXTENSION', 'CUTTER', 'OTHER', 'BODY', 'INSERT', 'NUT', 'PULL_STUD', 'SCREW', 'WRENCH');

-- CreateEnum
CREATE TYPE "ColletType" AS ENUM ('STANDARD', 'SEALED', 'COOLANT_PORT', 'TAP');

-- CreateEnum
CREATE TYPE "LengthUnit" AS ENUM ('MM', 'INCH');

-- CreateEnum
CREATE TYPE "ReorderMethod" AS ENUM ('NONE', 'MIN_MAX', 'KANBAN');

-- CreateEnum
CREATE TYPE "LengthStyle" AS ENUM ('STUB', 'STANDARD', 'LONG', 'REACH');

-- CreateEnum
CREATE TYPE "ItemStatus" AS ENUM ('ACTIVE', 'PHASING_OUT', 'RETIRED');

-- CreateEnum
CREATE TYPE "InventoryTxnType" AS ENUM ('RECEIVE', 'BUILD_ALLOCATE', 'TEARDOWN_RETURN', 'CONSUME', 'SCRAP', 'COUNT_ADJUST');

-- CreateEnum
CREATE TYPE "BinStatus" AS ENUM ('RESERVED', 'OPEN', 'ENDED');

-- CreateEnum
CREATE TYPE "StockingStatus" AS ENUM ('PREBUILT', 'BUILD_ON_DEMAND', 'JOB_TEMP', 'RETIRED');

-- CreateEnum
CREATE TYPE "ChangerSize" AS ENUM ('HEAVY', 'LARGE');

-- CreateEnum
CREATE TYPE "TouchOffMethod" AS ENUM ('AUTO', 'MANUAL');

-- CreateEnum
CREATE TYPE "BuildStatus" AS ENUM ('BUILT', 'TORN_DOWN');

-- CreateEnum
CREATE TYPE "MeasureSource" AS ENUM ('OTS_AUTO', 'OTS_MANUAL', 'IMPORTED', 'NOMINAL', 'CONTROL');

-- CreateEnum
CREATE TYPE "SlotKind" AS ENUM ('PROBE', 'FLEX', 'RESIDENT');

-- CreateEnum
CREATE TYPE "SlotEventType" AS ENUM ('ASSIGN', 'RELEASE', 'MEASURED', 'WEAR_CAPTURED', 'POCKET_IN', 'POCKET_OUT', 'OFFSET_CLEARED');

-- CreateEnum
CREATE TYPE "PlanStatus" AS ENUM ('DRAFT', 'LOADING', 'VERIFIED', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LineAction" AS ENUM ('READY', 'LOAD_POCKET', 'BUILD_TOUCH_OFF', 'SHORTAGE', 'JOB_BUILD');

-- CreateEnum
CREATE TYPE "JobToolDisposition" AS ENUM ('KEPT_BUILT', 'KEPT_RECIPE', 'DISCARDED');

-- CreateEnum
CREATE TYPE "LineStatus" AS ENUM ('OPEN', 'DONE');

-- CreateTable
CREATE TABLE "ComponentItem" (
    "id" TEXT NOT NULL,
    "kind" "ComponentKind" NOT NULL,
    "manufacturer" TEXT NOT NULL,
    "partNumber" TEXT,
    "description" TEXT NOT NULL,
    "fusionName" TEXT,
    "lengthStyle" "LengthStyle",
    "lbsMm" DECIMAL(10,4),
    "geometry" JSONB NOT NULL,
    "nativeUnit" "LengthUnit" NOT NULL DEFAULT 'MM',
    "supplierName" TEXT,
    "supplierPartNumber" TEXT,
    "unitCost" DECIMAL(10,2),
    "leadTimeDays" INTEGER,
    "reorderMethod" "ReorderMethod" NOT NULL DEFAULT 'NONE',
    "minQty" INTEGER,
    "maxQty" INTEGER,
    "kanbanBinQty" INTEGER,
    "kanbanCards" INTEGER,
    "cuttingToolNumber" INTEGER,
    "formerCuttingToolNumber" INTEGER,
    "storageLocation" TEXT,
    "qtyOnShelf" INTEGER NOT NULL DEFAULT 0,
    "qtyInBuilds" INTEGER NOT NULL DEFAULT 0,
    "status" "ItemStatus" NOT NULL DEFAULT 'ACTIVE',
    "supersededById" TEXT,
    "retiredAt" TIMESTAMP(3),
    "importKey" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ComponentItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BodySeat" (
    "bodyId" TEXT NOT NULL,
    "seat" TEXT NOT NULL DEFAULT '',
    "qty" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "BodySeat_pkey" PRIMARY KEY ("bodyId","seat")
);

-- CreateTable
CREATE TABLE "ComponentPart" (
    "ownerId" TEXT NOT NULL,
    "partId" TEXT NOT NULL,
    "qty" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ComponentPart_pkey" PRIMARY KEY ("ownerId","partId")
);

-- CreateTable
CREATE TABLE "InventoryTxn" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "type" "InventoryTxnType" NOT NULL,
    "qty" INTEGER NOT NULL,
    "rtaBuildId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InventoryTxn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StorageDrawer" (
    "id" TEXT NOT NULL,
    "cabinet" TEXT NOT NULL DEFAULT '1',
    "number" INTEGER NOT NULL,
    "firstBin" INTEGER NOT NULL,
    "lastBin" INTEGER NOT NULL,
    "maxDiameterMm" DECIMAL(10,4),
    "maxLengthMm" DECIMAL(10,4),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StorageDrawer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BinAssignment" (
    "id" TEXT NOT NULL,
    "binNumber" INTEGER NOT NULL,
    "itemId" TEXT NOT NULL,
    "status" "BinStatus" NOT NULL,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "endReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BinAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ToolRack" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "positions" INTEGER NOT NULL DEFAULT 100,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ToolRack_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RtaDefinition" (
    "id" TEXT NOT NULL,
    "rtaNumber" INTEGER,
    "jobLabel" TEXT,
    "rackId" TEXT,
    "rackPosition" INTEGER,
    "name" TEXT NOT NULL,
    "materials" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lbsMm" DECIMAL(10,4),
    "fusionName" TEXT,
    "holderId" TEXT NOT NULL,
    "colletId" TEXT,
    "cutterId" TEXT NOT NULL,
    "stickoutMm" DECIMAL(10,4) NOT NULL,
    "colletType" "ColletType",
    "colletSizeMm" DECIMAL(10,4),
    "variant" TEXT,
    "signature" TEXT NOT NULL,
    "stockingStatus" "StockingStatus" NOT NULL,
    "nominalGaugeLengthMm" DECIMAL(10,4),
    "touchOff" "TouchOffMethod" NOT NULL DEFAULT 'AUTO',
    "changerSize" "ChangerSize",
    "fusionGuid" TEXT,
    "formerFusionGuid" TEXT,
    "fusionToolNumber" INTEGER,
    "residentToolNumber" INTEGER,
    "notes" TEXT,
    "supersededById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RtaDefinition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RtaInsert" (
    "rtaDefinitionId" TEXT NOT NULL,
    "seat" TEXT NOT NULL DEFAULT '',
    "insertId" TEXT NOT NULL,

    CONSTRAINT "RtaInsert_pkey" PRIMARY KEY ("rtaDefinitionId","seat")
);

-- CreateTable
CREATE TABLE "RtaExtension" (
    "rtaDefinitionId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "extensionId" TEXT NOT NULL,
    "stickoutMm" DECIMAL(10,4) NOT NULL,

    CONSTRAINT "RtaExtension_pkey" PRIMARY KEY ("rtaDefinitionId","sequence")
);

-- CreateTable
CREATE TABLE "RtaBuild" (
    "id" TEXT NOT NULL,
    "rtaDefinitionId" TEXT NOT NULL,
    "buildSeq" INTEGER NOT NULL,
    "status" "BuildStatus" NOT NULL,
    "builtAt" TIMESTAMP(3) NOT NULL,
    "tornDownAt" TIMESTAMP(3),
    "measuredLengthMm" DECIMAL(10,4),
    "measuredAt" TIMESTAMP(3),
    "measuredOnMachineId" TEXT,
    "measureSource" "MeasureSource",
    "lengthTrusted" BOOLEAN NOT NULL DEFAULT false,
    "needsTouchOff" BOOLEAN NOT NULL DEFAULT false,
    "lengthWearMm" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "diameterWearMm" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "wearCapturedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RtaBuild_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Machine" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "connection" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL,
    "pocketCount" INTEGER NOT NULL,
    "offsetCount" INTEGER NOT NULL,
    "probeToolNumber" INTEGER NOT NULL,
    "flexFirst" INTEGER NOT NULL,
    "flexLast" INTEGER NOT NULL,
    "residentFirst" INTEGER NOT NULL,
    "programMeasuresUpToMm" DECIMAL(10,4) NOT NULL,
    "maxSpindleRpm" INTEGER NOT NULL,
    "lengthMatchTolMm" DECIMAL(10,4) NOT NULL,
    "lastPolledAt" TIMESTAMP(3),
    "lastPollError" TEXT,
    "lastGoodPollAt" TIMESTAMP(3),
    "availability" TEXT,
    "controllerMode" TEXT,
    "runStatus" TEXT,
    "program" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Machine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ToolSlot" (
    "id" TEXT NOT NULL,
    "machineId" TEXT NOT NULL,
    "toolNumber" INTEGER NOT NULL,
    "kind" "SlotKind" NOT NULL,
    "rtaBuildId" TEXT,
    "assignedAt" TIMESTAMP(3),
    "assignedForPlanId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ToolSlot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SlotEvent" (
    "id" TEXT NOT NULL,
    "slotId" TEXT NOT NULL,
    "type" "SlotEventType" NOT NULL,
    "rtaBuildId" TEXT,
    "lengthMm" DECIMAL(10,4),
    "pocket" TEXT,
    "source" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SlotEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MachineReading" (
    "machineId" TEXT NOT NULL,
    "toolNumber" INTEGER NOT NULL,
    "pocket" TEXT,
    "toolType" TEXT NOT NULL,
    "lengthMm" DECIMAL(10,4),
    "lengthWearMm" DECIMAL(10,4),
    "diameterGeometryMm" DECIMAL(10,4),
    "diameterWearMm" DECIMAL(10,4),
    "diameterMm" DECIMAL(10,4),
    "readAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MachineReading_pkey" PRIMARY KEY ("machineId","toolNumber")
);

-- CreateTable
CREATE TABLE "CuttingData" (
    "id" TEXT NOT NULL,
    "rtaDefinitionId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "material" TEXT,
    "operation" TEXT,
    "rpm" DECIMAL(14,6),
    "surfaceMPerMin" DECIMAL(14,6),
    "feedPerToothMm" DECIMAL(14,6),
    "feedMmPerMin" DECIMAL(14,6),
    "plungePerRevMm" DECIMAL(14,6),
    "plungeMmPerMin" DECIMAL(14,6),
    "rampMmPerMin" DECIMAL(14,6),
    "retractMmPerMin" DECIMAL(14,6),
    "coolant" TEXT NOT NULL,
    "depthMm" DECIMAL(14,6),
    "widthMm" DECIMAL(14,6),
    "notes" TEXT,
    "presetName" TEXT NOT NULL,
    "fusionPresetGuid" TEXT,
    "fusionSeen" JSONB,
    "followedFrom" JSONB,
    "removedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CuttingData_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedReading" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "capturedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedReading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChangeoverPlan" (
    "id" TEXT NOT NULL,
    "machineId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" "PlanStatus" NOT NULL,
    "documentName" TEXT,
    "documentId" TEXT,
    "setups" TEXT[],
    "errors" TEXT[],
    "removals" JSONB NOT NULL DEFAULT '[]',
    "preparedAt" TIMESTAMP(3),
    "loadingAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChangeoverPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChangeoverLine" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "rtaDefinitionId" TEXT,
    "toolNumber" INTEGER,
    "action" "LineAction" NOT NULL,
    "manualTouchOff" BOOLEAN NOT NULL DEFAULT false,
    "shortageNote" TEXT,
    "fusionGuid" TEXT NOT NULL,
    "documentToolNumber" INTEGER,
    "description" TEXT NOT NULL,
    "diameterMm" DECIMAL(10,4),
    "stickoutMm" DECIMAL(10,4),
    "setups" TEXT[],
    "needsBuild" BOOLEAN NOT NULL DEFAULT false,
    "evictsRtaId" TEXT,
    "notes" TEXT[],
    "outOfDate" TEXT,
    "toolJson" JSONB,
    "disposition" "JobToolDisposition",
    "status" "LineStatus" NOT NULL DEFAULT 'OPEN',
    "controlLengthMm" DECIMAL(10,4),
    "doneAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChangeoverLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportResolution" (
    "id" TEXT NOT NULL,
    "reviewKey" TEXT NOT NULL,
    "choice" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImportResolution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportRun" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "snapshotTakenAt" TIMESTAMP(3),
    "summary" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ComponentItem_cuttingToolNumber_key" ON "ComponentItem"("cuttingToolNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ComponentItem_formerCuttingToolNumber_key" ON "ComponentItem"("formerCuttingToolNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ComponentItem_importKey_key" ON "ComponentItem"("importKey");

-- CreateIndex
CREATE INDEX "ComponentItem_kind_idx" ON "ComponentItem"("kind");

-- CreateIndex
CREATE UNIQUE INDEX "ComponentItem_manufacturer_partNumber_key" ON "ComponentItem"("manufacturer", "partNumber");

-- CreateIndex
CREATE INDEX "ComponentPart_partId_idx" ON "ComponentPart"("partId");

-- CreateIndex
CREATE INDEX "InventoryTxn_itemId_createdAt_idx" ON "InventoryTxn"("itemId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "StorageDrawer_number_key" ON "StorageDrawer"("number");

-- CreateIndex
CREATE UNIQUE INDEX "StorageDrawer_firstBin_key" ON "StorageDrawer"("firstBin");

-- CreateIndex
CREATE INDEX "BinAssignment_binNumber_idx" ON "BinAssignment"("binNumber");

-- CreateIndex
CREATE INDEX "BinAssignment_itemId_idx" ON "BinAssignment"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "ToolRack_name_key" ON "ToolRack"("name");

-- CreateIndex
CREATE UNIQUE INDEX "RtaDefinition_rtaNumber_key" ON "RtaDefinition"("rtaNumber");

-- CreateIndex
CREATE UNIQUE INDEX "RtaDefinition_signature_key" ON "RtaDefinition"("signature");

-- CreateIndex
CREATE UNIQUE INDEX "RtaDefinition_fusionGuid_key" ON "RtaDefinition"("fusionGuid");

-- CreateIndex
CREATE UNIQUE INDEX "RtaDefinition_residentToolNumber_key" ON "RtaDefinition"("residentToolNumber");

-- CreateIndex
CREATE INDEX "RtaDefinition_stockingStatus_idx" ON "RtaDefinition"("stockingStatus");

-- CreateIndex
CREATE INDEX "RtaDefinition_formerFusionGuid_idx" ON "RtaDefinition"("formerFusionGuid");

-- CreateIndex
CREATE UNIQUE INDEX "RtaDefinition_rackId_rackPosition_key" ON "RtaDefinition"("rackId", "rackPosition");

-- CreateIndex
CREATE INDEX "RtaInsert_insertId_idx" ON "RtaInsert"("insertId");

-- CreateIndex
CREATE UNIQUE INDEX "RtaBuild_rtaDefinitionId_buildSeq_key" ON "RtaBuild"("rtaDefinitionId", "buildSeq");

-- CreateIndex
CREATE UNIQUE INDEX "Machine_name_key" ON "Machine"("name");

-- CreateIndex
CREATE UNIQUE INDEX "ToolSlot_machineId_toolNumber_key" ON "ToolSlot"("machineId", "toolNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ToolSlot_machineId_rtaBuildId_key" ON "ToolSlot"("machineId", "rtaBuildId");

-- CreateIndex
CREATE INDEX "SlotEvent_slotId_createdAt_idx" ON "SlotEvent"("slotId", "createdAt");

-- CreateIndex
CREATE INDEX "SlotEvent_rtaBuildId_createdAt_idx" ON "SlotEvent"("rtaBuildId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CuttingData_rtaDefinitionId_fusionPresetGuid_key" ON "CuttingData"("rtaDefinitionId", "fusionPresetGuid");

-- CreateIndex
CREATE INDEX "ChangeoverPlan_documentId_idx" ON "ChangeoverPlan"("documentId");

-- CreateIndex
CREATE INDEX "ChangeoverLine_planId_idx" ON "ChangeoverLine"("planId");

-- CreateIndex
CREATE UNIQUE INDEX "ImportResolution_reviewKey_key" ON "ImportResolution"("reviewKey");

-- AddForeignKey
ALTER TABLE "ComponentItem" ADD CONSTRAINT "ComponentItem_supersededById_fkey" FOREIGN KEY ("supersededById") REFERENCES "ComponentItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BodySeat" ADD CONSTRAINT "BodySeat_bodyId_fkey" FOREIGN KEY ("bodyId") REFERENCES "ComponentItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ComponentPart" ADD CONSTRAINT "ComponentPart_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "ComponentItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ComponentPart" ADD CONSTRAINT "ComponentPart_partId_fkey" FOREIGN KEY ("partId") REFERENCES "ComponentItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryTxn" ADD CONSTRAINT "InventoryTxn_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "ComponentItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryTxn" ADD CONSTRAINT "InventoryTxn_rtaBuildId_fkey" FOREIGN KEY ("rtaBuildId") REFERENCES "RtaBuild"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BinAssignment" ADD CONSTRAINT "BinAssignment_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "ComponentItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RtaDefinition" ADD CONSTRAINT "RtaDefinition_rackId_fkey" FOREIGN KEY ("rackId") REFERENCES "ToolRack"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RtaDefinition" ADD CONSTRAINT "RtaDefinition_holderId_fkey" FOREIGN KEY ("holderId") REFERENCES "ComponentItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RtaDefinition" ADD CONSTRAINT "RtaDefinition_colletId_fkey" FOREIGN KEY ("colletId") REFERENCES "ComponentItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RtaDefinition" ADD CONSTRAINT "RtaDefinition_cutterId_fkey" FOREIGN KEY ("cutterId") REFERENCES "ComponentItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RtaDefinition" ADD CONSTRAINT "RtaDefinition_supersededById_fkey" FOREIGN KEY ("supersededById") REFERENCES "RtaDefinition"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RtaInsert" ADD CONSTRAINT "RtaInsert_rtaDefinitionId_fkey" FOREIGN KEY ("rtaDefinitionId") REFERENCES "RtaDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RtaInsert" ADD CONSTRAINT "RtaInsert_insertId_fkey" FOREIGN KEY ("insertId") REFERENCES "ComponentItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RtaExtension" ADD CONSTRAINT "RtaExtension_rtaDefinitionId_fkey" FOREIGN KEY ("rtaDefinitionId") REFERENCES "RtaDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RtaExtension" ADD CONSTRAINT "RtaExtension_extensionId_fkey" FOREIGN KEY ("extensionId") REFERENCES "ComponentItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RtaBuild" ADD CONSTRAINT "RtaBuild_rtaDefinitionId_fkey" FOREIGN KEY ("rtaDefinitionId") REFERENCES "RtaDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RtaBuild" ADD CONSTRAINT "RtaBuild_measuredOnMachineId_fkey" FOREIGN KEY ("measuredOnMachineId") REFERENCES "Machine"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ToolSlot" ADD CONSTRAINT "ToolSlot_machineId_fkey" FOREIGN KEY ("machineId") REFERENCES "Machine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ToolSlot" ADD CONSTRAINT "ToolSlot_rtaBuildId_fkey" FOREIGN KEY ("rtaBuildId") REFERENCES "RtaBuild"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ToolSlot" ADD CONSTRAINT "ToolSlot_assignedForPlanId_fkey" FOREIGN KEY ("assignedForPlanId") REFERENCES "ChangeoverPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SlotEvent" ADD CONSTRAINT "SlotEvent_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "ToolSlot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SlotEvent" ADD CONSTRAINT "SlotEvent_rtaBuildId_fkey" FOREIGN KEY ("rtaBuildId") REFERENCES "RtaBuild"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MachineReading" ADD CONSTRAINT "MachineReading_machineId_fkey" FOREIGN KEY ("machineId") REFERENCES "Machine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CuttingData" ADD CONSTRAINT "CuttingData_rtaDefinitionId_fkey" FOREIGN KEY ("rtaDefinitionId") REFERENCES "RtaDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeoverPlan" ADD CONSTRAINT "ChangeoverPlan_machineId_fkey" FOREIGN KEY ("machineId") REFERENCES "Machine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeoverLine" ADD CONSTRAINT "ChangeoverLine_planId_fkey" FOREIGN KEY ("planId") REFERENCES "ChangeoverPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeoverLine" ADD CONSTRAINT "ChangeoverLine_rtaDefinitionId_fkey" FOREIGN KEY ("rtaDefinitionId") REFERENCES "RtaDefinition"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- No sister tools: one built assembly per RTA.
CREATE UNIQUE INDEX "RtaBuild_one_built_per_definition"
  ON "RtaBuild" ("rtaDefinitionId") WHERE "status" = 'BUILT';

-- One item per bin.
CREATE UNIQUE INDEX "BinAssignment_one_active_per_bin"
  ON "BinAssignment" ("binNumber") WHERE "status" IN ('OPEN', 'RESERVED');

-- An item sits in one bin at a time.
CREATE UNIQUE INDEX "BinAssignment_one_open_per_item"
  ON "BinAssignment" ("itemId") WHERE "status" = 'OPEN';
