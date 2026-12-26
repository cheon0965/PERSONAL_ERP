import { Prisma } from '@prisma/client';
import { conflictError } from '../../../../common/application/errors/app-error';

import { readCollectingAccountingPeriodStatuses } from '../../domain/accounting-period-transition.policy';

type PeriodScope = {
  tenantId: string;
  ledgerId: string;
  periodId: string;
};

// MySQL REPEATABLE READ에서 일반 조회 전에 잠근다. 원천 기간과 차월을
// 함께 다루는 작업은 항상 원천 → 차월 순서로 호출한다.
export async function lockAccountingPeriod(
  tx: Prisma.TransactionClient,
  scope: PeriodScope
) {
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM AccountingPeriod
    WHERE id = ${scope.periodId} AND tenantId = ${scope.tenantId} AND ledgerId = ${scope.ledgerId}
    FOR UPDATE
  `;
  if (locked.length !== 1) {
    throw conflictError(
      '운영 기간이 변경되었습니다. 목록을 새로고침해 주세요.'
    );
  }
}

// 마감과 경합하면 잠금을 얻은 시점의 상태로 수집 가능 여부를 다시 판정한다.
export async function lockCollectingPeriod(
  tx: Prisma.TransactionClient,
  scope: PeriodScope
) {
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM AccountingPeriod
    WHERE id = ${scope.periodId} AND tenantId = ${scope.tenantId} AND ledgerId = ${scope.ledgerId}
      AND status IN (${Prisma.join(readCollectingAccountingPeriodStatuses())})
    FOR UPDATE
  `;
  if (locked.length !== 1) {
    throw conflictError(
      '운영 기간이 변경되었거나 마감되었습니다. 새로고침한 뒤 다시 시도해 주세요.'
    );
  }
}

export async function assertLockedClosingSnapshot(
  tx: Prisma.TransactionClient,
  scope: PeriodScope & { sourceClosingSnapshotId: string }
) {
  const [period, snapshot] = await Promise.all([
    tx.accountingPeriod.findFirst({
      where: {
        id: scope.periodId,
        tenantId: scope.tenantId,
        ledgerId: scope.ledgerId
      },
      select: { status: true }
    }),
    tx.closingSnapshot.findUnique({
      where: { periodId: scope.periodId },
      select: { id: true }
    })
  ]);
  if (
    period?.status !== 'LOCKED' ||
    snapshot?.id !== scope.sourceClosingSnapshotId
  ) {
    throw conflictError(
      '원천 마감 스냅샷이 변경되었습니다. 새로고침한 뒤 다시 시도해 주세요.'
    );
  }
}
