import { ConflictException } from '@nestjs/common';
import type {
  AccountSubjectKind,
  AccountingPeriodStatus
} from '@prisma/client';
import type {
  ReportingHighlightItem,
  ReportingTrendPoint
} from '@personal-erp/contracts';
import { addMoneyWon, subtractMoneyWon } from '@personal-erp/money';

export type JournalLineMetricInput = {
  debitAmount: number;
  creditAmount: number;
  accountSubject: {
    subjectKind: AccountSubjectKind;
  };
};

export const planMatchInclude = {
  matchedCollectedTransaction: {
    select: { status: true, postedJournalEntry: { select: { id: true } } }
  }
} as const;

export type PlanMatch = {
  matchedCollectedTransaction?: {
    status: string;
    postedJournalEntry?: { id: string } | null;
  } | null;
};

export function hasPendingMatch(item: PlanMatch) {
  const match = item.matchedCollectedTransaction;
  return (
    !!match &&
    !match.postedJournalEntry &&
    ['COLLECTED', 'REVIEWED', 'READY_TO_POST'].includes(match.status)
  );
}

export function resolveReportingCash(input: {
  basisStatus: string;
  targetClosingSnapshot: { cashBalanceWon: number } | null;
  currentFundingBalanceWon: number;
}) {
  if (input.basisStatus !== 'OFFICIAL_LOCKED')
    return input.currentFundingBalanceWon;
  if (!input.targetClosingSnapshot)
    throw new ConflictException('잠금 기간의 마감 스냅샷을 찾을 수 없습니다.');
  return input.targetClosingSnapshot.cashBalanceWon;
}

export type PlanItemMetricInput = PlanMatch & {
  plannedAmount: number;
  status: 'DRAFT' | 'MATCHED' | 'CONFIRMED' | 'SKIPPED' | 'EXPIRED';
  ledgerTransactionTypeId: string;
};

export type LedgerTransactionTypeMetricInput = {
  id: string;
  flowKind: 'INCOME' | 'EXPENSE' | 'TRANSFER';
};

export type ClosingSnapshotMetricInput = {
  totalAssetAmount: number;
  totalLiabilityAmount: number;
  periodPnLAmount: number;
};

export function summarizeJournalLines(lines: JournalLineMetricInput[]) {
  return lines.reduce(
    (summary, line) => {
      switch (line.accountSubject.subjectKind) {
        case 'INCOME':
          summary.incomeWon = addMoneyWon(
            summary.incomeWon,
            subtractMoneyWon(line.creditAmount, line.debitAmount)
          );
          break;
        case 'EXPENSE':
          summary.expenseWon = addMoneyWon(
            summary.expenseWon,
            subtractMoneyWon(line.debitAmount, line.creditAmount)
          );
          break;
        default:
          break;
      }

      return summary;
    },
    {
      incomeWon: 0,
      expenseWon: 0
    }
  );
}

export function isRemainingPlan(
  item: PlanMatch & Pick<PlanItemMetricInput, 'status'>
) {
  return (
    item.status === 'DRAFT' ||
    (item.status === 'MATCHED' && !hasPendingMatch(item))
  );
}

export function summarizeRemainingPlanItems(input: {
  planItems: PlanItemMetricInput[];
  ledgerTransactionTypes: LedgerTransactionTypeMetricInput[];
}) {
  const flowKindByTypeId = new Map(
    input.ledgerTransactionTypes.map((item) => [item.id, item.flowKind])
  );

  return input.planItems.reduce(
    (summary, item) => {
      if (!isRemainingPlan(item)) {
        return summary;
      }

      const flowKind = flowKindByTypeId.get(item.ledgerTransactionTypeId);
      if (flowKind === 'INCOME') {
        summary.plannedIncomeWon = addMoneyWon(
          summary.plannedIncomeWon,
          item.plannedAmount
        );
      } else if (flowKind === 'EXPENSE') {
        summary.plannedExpenseWon = addMoneyWon(
          summary.plannedExpenseWon,
          item.plannedAmount
        );
      }

      return summary;
    },
    {
      plannedIncomeWon: 0,
      plannedExpenseWon: 0
    }
  );
}

export function buildTrendPoint(input: {
  periodId: string;
  monthLabel: string;
  periodStatus: AccountingPeriodStatus;
  incomeWon: number;
  expenseWon: number;
  plannedIncomeWon: number;
  plannedExpenseWon: number;
  actualBalanceWon: number | null;
  closingSnapshot: ClosingSnapshotMetricInput | null;
}): ReportingTrendPoint {
  const periodPnLWon = input.closingSnapshot
    ? input.closingSnapshot.periodPnLAmount
    : subtractMoneyWon(input.incomeWon, input.expenseWon);
  const cashWon = input.actualBalanceWon;
  const netWorthWon = input.closingSnapshot
    ? subtractMoneyWon(
        input.closingSnapshot.totalAssetAmount,
        input.closingSnapshot.totalLiabilityAmount
      )
    : null;

  return {
    periodId: input.periodId,
    monthLabel: input.monthLabel,
    periodStatus: input.periodStatus,
    incomeWon: input.incomeWon,
    expenseWon: input.expenseWon,
    plannedIncomeWon: input.plannedIncomeWon,
    plannedExpenseWon: input.plannedExpenseWon,
    periodPnLWon,
    cashWon,
    netWorthWon,
    isOfficial: input.periodStatus === 'LOCKED'
  };
}

export function buildOperationalHighlights(input: {
  expectedMonthEndBalanceWon: number;
  safetySurplusWon: number;
  plannedExpenseWon: number;
  officialComparisonNetWorthWon: number | null;
}): ReportingHighlightItem[] {
  return [
    {
      label: '예상 기간말 잔액',
      amountWon: input.expectedMonthEndBalanceWon,
      tone: input.expectedMonthEndBalanceWon >= 0 ? 'POSITIVE' : 'NEGATIVE'
    },
    {
      label: '안전 잉여',
      amountWon: input.safetySurplusWon,
      tone: input.safetySurplusWon >= 0 ? 'POSITIVE' : 'NEGATIVE'
    },
    {
      label: '남은 계획 지출',
      amountWon: input.plannedExpenseWon,
      tone: input.plannedExpenseWon === 0 ? 'NEUTRAL' : 'NEGATIVE'
    },
    ...(input.officialComparisonNetWorthWon === null
      ? []
      : [
          {
            label: '최근 공식 순자산',
            amountWon: input.officialComparisonNetWorthWon,
            tone: 'NEUTRAL' as const
          }
        ])
  ];
}
