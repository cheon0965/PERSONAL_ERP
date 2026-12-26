import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/** 개별 생성과 월별 일괄 생성 모두 같은 상환 일정에 한 번만 연결한다. */
export async function linkRepaymentPlan(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    ledgerId: string;
    repaymentId: string;
    planItemId: string;
    dueDate: Date;
    amount: number;
    fundingAccountId: string;
  }
) {
  const result = await tx.liabilityRepaymentSchedule.updateMany({
    where: {
      id: input.repaymentId,
      tenantId: input.tenantId,
      ledgerId: input.ledgerId,
      linkedPlanItemId: null,
      postedJournalEntryId: null,
      dueDate: input.dueDate,
      totalAmount: input.amount,
      status: { in: ['SCHEDULED', 'PLANNED', 'MATCHED'] },
      agreement: {
        status: 'ACTIVE',
        defaultFundingAccountId: input.fundingAccountId
      }
    },
    data: { linkedPlanItemId: input.planItemId, status: 'MATCHED' }
  });
  if (result.count !== 1) {
    // 호출 트랜잭션 전체를 취소해 새 계획과 수집 거래가 중복으로 남지 않게 한다.
    throw new ConflictException(
      '상환 일정이 변경되었거나 이미 다른 계획에 연결되었습니다. 새로고침 후 다시 시도해 주세요.'
    );
  }
}
