import type {
  AccountingPeriodItem,
  OperationsImportBatchStatusItem
} from '@personal-erp/contracts';
import type {
  LedgerTransactionFlowKind,
  ImportedRowParseStatus,
  Prisma
} from '@prisma/client';

export type ReferenceReadinessGap = {
  key: string;
  label: string;
  href: string;
};

export type ImportRowSnapshot = {
  parseStatus: ImportedRowParseStatus;
  createdCollectedTransaction?: { id: string } | null;
};

export type ImportBatchSnapshot = {
  periodId: string | null;
  id: string;
  sourceKind: OperationsImportBatchStatusItem['sourceKind'];
  fileName: string;
  rowCount: number;
  parseStatus: OperationsImportBatchStatusItem['parseStatus'];
  uploadedAt: Date;
  rows: ImportRowSnapshot[];
};

export type OperationsSnapshot = {
  generatedAt: string;
  currentPeriod: AccountingPeriodItem | null;
  readinessGaps: ReferenceReadinessGap[];
  unresolvedTransactionCount: number;
  latestUnresolvedAt: Date | null;
  importBatches: ImportBatchSnapshot[];
  remainingPlanItems: Array<{
    ledgerTransactionType: { flowKind: LedgerTransactionFlowKind };
    plannedAmount: Prisma.Decimal | number;
  }>;
  financialStatementSnapshotCount: number;
  carryForwardCreated: boolean;
  failedAuditEvents: Array<{
    id: string;
    eventName: string;
    requestId: string | null;
    occurredAt: Date;
  }>;
  successfulAuditEvents: Array<{
    id: string;
    eventName: string;
    requestId: string | null;
    occurredAt: Date;
  }>;
  deniedAuditEvents: Array<{
    id: string;
    eventName: string;
    action: string | null;
    requestId: string | null;
    occurredAt: Date;
  }>;
};
