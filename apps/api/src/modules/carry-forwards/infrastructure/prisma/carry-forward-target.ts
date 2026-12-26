import type { Prisma } from '@prisma/client';
import {
  conflictError,
  notFoundError
} from '../../../../common/application/errors/app-error';
import { assertCarryForwardCanBeCanceled } from '../../domain/carry-forward.policy';

export async function removeUnusedCarryForward(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    ledgerId: string;
    fromPeriodId: string;
    targetPeriodId: string;
    recordId: string;
  }
) {
  const record = await tx.carryForwardRecord.findFirst({
    where: {
      id: input.recordId,
      tenantId: input.tenantId,
      ledgerId: input.ledgerId,
      fromPeriodId: input.fromPeriodId,
      toPeriodId: input.targetPeriodId
    }
  });
  if (
    !record ||
    record.id !== input.recordId ||
    record.toPeriodId !== input.targetPeriodId
  ) {
    throw conflictError(
      '차기 이월 기록이 변경되었습니다. 목록을 새로고침해 주세요.'
    );
  }

  const [targetPeriod, targetOpeningBalanceSnapshot] = await Promise.all([
    tx.accountingPeriod.findFirst({
      where: {
        id: record.toPeriodId,
        tenantId: input.tenantId,
        ledgerId: input.ledgerId
      },
      select: { id: true, status: true }
    }),
    tx.openingBalanceSnapshot.findUnique({
      where: { effectivePeriodId: record.toPeriodId }
    })
  ]);

  if (!targetPeriod || !targetOpeningBalanceSnapshot) {
    throw notFoundError(
      '차기 이월 취소에 필요한 다음 운영 기간 기준을 찾을 수 없습니다.'
    );
  }

  assertCarryForwardCanBeCanceled({
    targetPeriodStatus: targetPeriod.status,
    targetOpeningBalanceSourceKind: targetOpeningBalanceSnapshot.sourceKind,
    createdJournalEntryId: record.createdJournalEntryId,
    targetUsageCounts: await readTargetUsageCounts(tx, {
      tenantId: input.tenantId,
      ledgerId: input.ledgerId,
      targetPeriodId: record.toPeriodId
    })
  });

  await tx.balanceSnapshotLine.deleteMany({
    where: { openingSnapshotId: targetOpeningBalanceSnapshot.id }
  });
  const deletedSnapshot = await tx.openingBalanceSnapshot.deleteMany({
    where: {
      id: targetOpeningBalanceSnapshot.id,
      tenantId: input.tenantId,
      ledgerId: input.ledgerId,
      effectivePeriodId: record.toPeriodId
    }
  });
  const deletedRecord = await tx.carryForwardRecord.deleteMany({
    where: {
      id: record.id,
      tenantId: input.tenantId,
      ledgerId: input.ledgerId
    }
  });

  if (deletedSnapshot.count !== 1 || deletedRecord.count !== 1) {
    throw conflictError('차기 이월 기준이 변경되어 취소할 수 없습니다.');
  }
  return { record, openingBalanceSnapshotId: targetOpeningBalanceSnapshot.id };
}
export async function readTargetUsageCounts(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    ledgerId: string;
    targetPeriodId: string;
  }
) {
  const [
    planItems,
    operationalNotes,
    collectedTransactions,
    importBatches,
    journalEntries,
    financialStatementSnapshots,
    closingSnapshot
  ] = await Promise.all([
    tx.planItem.count({
      where: {
        tenantId: input.tenantId,
        ledgerId: input.ledgerId,
        periodId: input.targetPeriodId
      }
    }),
    tx.workspaceOperationalNote.count({
      where: {
        tenantId: input.tenantId,
        ledgerId: input.ledgerId,
        periodId: input.targetPeriodId
      }
    }),
    tx.collectedTransaction.count({
      where: {
        tenantId: input.tenantId,
        ledgerId: input.ledgerId,
        periodId: input.targetPeriodId
      }
    }),
    tx.importBatch.count({
      where: {
        tenantId: input.tenantId,
        ledgerId: input.ledgerId,
        periodId: input.targetPeriodId
      }
    }),
    tx.journalEntry.count({
      where: {
        tenantId: input.tenantId,
        ledgerId: input.ledgerId,
        periodId: input.targetPeriodId
      }
    }),
    tx.financialStatementSnapshot.count({
      where: {
        tenantId: input.tenantId,
        ledgerId: input.ledgerId,
        periodId: input.targetPeriodId
      }
    }),
    tx.closingSnapshot.findUnique({
      where: { periodId: input.targetPeriodId },
      select: { id: true }
    })
  ]);

  return {
    planItems,
    operationalNotes,
    collectedTransactions,
    importBatches,
    journalEntries,
    financialStatementSnapshots,
    closingSnapshots: closingSnapshot ? 1 : 0
  };
}
