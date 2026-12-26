import { Injectable } from '@nestjs/common';
import type { ReportingBasisStatus } from '@personal-erp/contracts';
import { sumMoneyWon } from '@personal-erp/money';
import { buildPlannedDates } from '../../plan-items/public';
import { AccountingPeriodStatus, Prisma } from '@prisma/client';
import { EFFECTIVE_JOURNAL_ENTRY_STATUSES } from '../../../common/accounting/journal-entry-status';
import {
  fromPrismaMoneyWon,
  type PrismaMoneyLike
} from '../../../common/money/prisma-money';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { readWorkspaceCurrentFundingBalanceWon } from '../../funding-accounts/readers/funding-account-live-balance.reader';
import {
  selectTrendPeriods,
  findPreviousLockedPeriod,
  selectOperationalPeriod
} from '../../reporting/model/reporting-period-selection';
import {
  planMatchInclude,
  type PlanMatch,
  summarizeJournalLines
} from '../../reporting/model/reporting-metrics';

const forecastPeriodInclude =
  Prisma.validator<Prisma.AccountingPeriodInclude>()({
    openingBalanceSnapshot: {
      select: {
        sourceKind: true
      }
    },
    statusHistory: {
      orderBy: {
        changedAt: 'desc'
      },
      select: {
        id: true,
        fromStatus: true,
        toStatus: true,
        eventType: true,
        reason: true,
        actorType: true,
        actorMembershipId: true,
        changedAt: true
      }
    }
  });

type ForecastPeriodRecord = Prisma.AccountingPeriodGetPayload<{
  include: typeof forecastPeriodInclude;
}>;

type ForecastJournalLineRecord = {
  debitAmount: number;
  creditAmount: number;
  accountSubject: {
    subjectKind: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE';
  };
};

type ForecastPlanItemRecord = PlanMatch & {
  plannedAmount: number;
  status: 'DRAFT' | 'MATCHED' | 'CONFIRMED' | 'SKIPPED' | 'EXPIRED';
  ledgerTransactionTypeId: string;
};

type ForecastClosingSnapshotRecord = {
  totalAssetAmount: number;
  totalLiabilityAmount: number;
  periodPnLAmount: number;
  cashBalanceWon: number;
};

export type ForecastTrendPeriodReadModel = {
  period: Pick<ForecastPeriodRecord, 'id' | 'year' | 'month' | 'status'>;
  journalLines: ForecastJournalLineRecord[];
  planItems: ForecastPlanItemRecord[];
  closingSnapshot: ForecastClosingSnapshotRecord | null;
};

export type ForecastCategoryJournalLineRecord = ForecastJournalLineRecord & {
  categoryName: string | null;
};

export type ForecastCategoryPlanItemRecord = ForecastPlanItemRecord & {
  categoryName: string | null;
};

export type ForecastRecurringRuleRecord = {
  id: string;
  title: string;
  amountWon: number;
  flowKind: 'INCOME' | 'EXPENSE' | 'TRANSFER';
  frequency: string;
};

export type ForecastInsurancePolicyRecord = {
  id: string;
  provider: string;
  productName: string;
  monthlyPremiumWon: number;
};

export type ForecastDebtRepaymentRecord = {
  id: string;
  lenderName: string;
  totalAmount: number;
  dueDate: Date;
};

export type MonthlyForecastReadModel = {
  targetPeriod: ForecastPeriodRecord;
  basisStatus: ReportingBasisStatus;
  minimumReserveWon: number | null;
  monthlySinkingFundWon: number | null;
  currentFundingBalanceWon: number;
  targetJournalLines: ForecastJournalLineRecord[];
  targetPlanItems: ForecastPlanItemRecord[];
  targetClosingSnapshot: ForecastClosingSnapshotRecord | null;
  ledgerTransactionTypes: Array<{
    id: string;
    flowKind: 'INCOME' | 'EXPENSE' | 'TRANSFER';
  }>;
  comparisonPeriod: Pick<
    ForecastPeriodRecord,
    'id' | 'year' | 'month' | 'status'
  > | null;
  comparisonClosingSnapshot: ForecastClosingSnapshotRecord | null;
  trend: ForecastTrendPeriodReadModel[];
  targetCategoryJournalLines: ForecastCategoryJournalLineRecord[];
  targetCategoryPlanItems: ForecastCategoryPlanItemRecord[];
  activeRecurringRules: ForecastRecurringRuleRecord[];
  activeInsurancePolicies: ForecastInsurancePolicyRecord[];
  nextMonthDebtRepayments: ForecastDebtRepaymentRecord[];
  nextPeriod: Pick<
    ForecastPeriodRecord,
    'id' | 'year' | 'month' | 'status'
  > | null;
  nextPeriodPlanItems: ForecastPlanItemRecord[];
  previousPeriodMetrics: {
    incomeWon: number;
    expenseWon: number;
    balanceWon: number | null;
  } | null;
};

@Injectable()
export class ForecastReadRepository {
  constructor(private readonly prisma: PrismaService) {}

  async getMonthlyForecastReadModel(input: {
    userId: string;
    tenantId: string;
    ledgerId: string;
    periodId?: string;
    monthLabel?: string;
  }): Promise<MonthlyForecastReadModel | null> {
    const [user, periods, ledgerTransactionTypes] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: input.userId },
        select: {
          settings: {
            select: {
              minimumReserveWon: true,
              monthlySinkingFundWon: true
            }
          }
        }
      }),
      this.prisma.accountingPeriod.findMany({
        where: {
          tenantId: input.tenantId,
          ledgerId: input.ledgerId
        },
        include: forecastPeriodInclude,
        orderBy: [{ year: 'desc' }, { month: 'desc' }]
      }),
      this.prisma.ledgerTransactionType.findMany({
        where: {
          tenantId: input.tenantId,
          ledgerId: input.ledgerId,
          isActive: true
        }
      })
    ]);

    const targetPeriod = selectOperationalPeriod(
      periods,
      input.periodId,
      input.monthLabel
    );
    if (!targetPeriod) {
      return null;
    }

    const comparisonPeriod = findPreviousLockedPeriod(periods, targetPeriod.id);
    const trendPeriods = selectTrendPeriods(periods, targetPeriod);
    const currentFundingBalanceWon =
      targetPeriod.status === AccountingPeriodStatus.LOCKED
        ? 0
        : await readWorkspaceCurrentFundingBalanceWon(
            this.prisma,
            { tenantId: input.tenantId, ledgerId: input.ledgerId },
            targetPeriod.endDate
          );
    const periodsToLoad = dedupePeriods([
      targetPeriod,
      ...(comparisonPeriod ? [comparisonPeriod] : []),
      ...trendPeriods
    ]);

    const periodMetrics = await Promise.all(
      periodsToLoad.map(async (period) => {
        const [journalLines, planItems, closingSnapshot] = await Promise.all([
          this.prisma.journalLine.findMany({
            where: {
              journalEntry: {
                tenantId: input.tenantId,
                ledgerId: input.ledgerId,
                periodId: period.id,
                status: { in: [...EFFECTIVE_JOURNAL_ENTRY_STATUSES] }
              }
            },
            include: {
              accountSubject: {
                select: {
                  subjectKind: true
                }
              }
            }
          }),
          this.prisma.planItem.findMany({
            include: planMatchInclude,
            where: {
              tenantId: input.tenantId,
              ledgerId: input.ledgerId,
              periodId: period.id
            }
          }),
          period.status === AccountingPeriodStatus.LOCKED
            ? loadClosingSnapshotMetrics(this.prisma, period.id)
            : null
        ]);

        return [
          period.id,
          {
            period: {
              id: period.id,
              year: period.year,
              month: period.month,
              status: period.status
            },
            journalLines: journalLines.map(mapForecastJournalLineRecord),
            planItems: planItems.map(mapForecastPlanItemRecord),
            closingSnapshot
          }
        ] as const;
      })
    );

    const nextYear =
      targetPeriod.month === 12 ? targetPeriod.year + 1 : targetPeriod.year;
    const nextMonth = targetPeriod.month === 12 ? 1 : targetPeriod.month + 1;

    const nextStart = new Date(Date.UTC(nextYear, nextMonth - 1, 1));
    const nextEnd = new Date(Date.UTC(nextYear, nextMonth, 1));
    const nextPeriodRecord = periods.find(
      (period) => period.year === nextYear && period.month === nextMonth
    );
    const prevPeriodRecord = trendPeriods.find((period) =>
      targetPeriod.month === 1
        ? period.year === targetPeriod.year - 1 && period.month === 12
        : period.year === targetPeriod.year &&
          period.month === targetPeriod.month - 1
    );

    const [
      categoryJournalLines,
      categoryPlanItems,
      recurringRules,
      insurancePolicies,
      debtRepayments,
      nextPeriodPlanItemsRaw
    ] = await Promise.all([
      this.prisma.journalLine.findMany({
        where: {
          journalEntry: {
            tenantId: input.tenantId,
            ledgerId: input.ledgerId,
            periodId: targetPeriod.id,
            status: { in: [...EFFECTIVE_JOURNAL_ENTRY_STATUSES] }
          }
        },
        include: {
          accountSubject: { select: { subjectKind: true } },
          journalEntry: {
            select: {
              sourceCollectedTransaction: {
                select: { category: { select: { name: true } } }
              },
              reversesJournalEntry: {
                select: {
                  sourceCollectedTransaction: {
                    select: { category: { select: { name: true } } }
                  }
                }
              }
            }
          }
        }
      }),
      this.prisma.planItem.findMany({
        where: {
          tenantId: input.tenantId,
          ledgerId: input.ledgerId,
          periodId: targetPeriod.id
        },
        include: { ...planMatchInclude, category: { select: { name: true } } }
      }),
      this.prisma.recurringRule.findMany({
        where: {
          tenantId: input.tenantId,
          ledgerId: input.ledgerId,
          isActive: true,
          startDate: { lt: nextEnd },
          OR: [{ endDate: null }, { endDate: { gte: nextStart } }]
        },
        include: {
          ledgerTransactionType: { select: { flowKind: true } },
          category: { select: { kind: true } }
        }
      }),
      this.prisma.insurancePolicy.findMany({
        where: {
          tenantId: input.tenantId,
          ledgerId: input.ledgerId,
          isActive: true,
          linkedRecurringRuleId: null,
          monthlyPremiumWon: { gt: 0 }
        }
      }),
      this.prisma.liabilityRepaymentSchedule.findMany({
        where: {
          tenantId: input.tenantId,
          ledgerId: input.ledgerId,
          dueDate: { gte: nextStart, lt: nextEnd },
          agreement: { status: 'ACTIVE' },
          status: { in: ['SCHEDULED', 'PLANNED'] }
        },
        include: { agreement: { select: { lenderName: true } } }
      }),
      nextPeriodRecord
        ? this.prisma.planItem.findMany({
            // 차월의 미확정 연결 거래는 선택월 현금에 들어가지 않으므로 예정액에 포함한다.
            where: {
              tenantId: input.tenantId,
              ledgerId: input.ledgerId,
              periodId: nextPeriodRecord.id
            }
          })
        : []
    ]);
    // 건너뛰거나 이미 처리한 일정도 동일 발생일의 규칙으로 되살리지 않는다.
    const plannedDates = new Set(
      nextPeriodPlanItemsRaw.map(
        (item) =>
          item.recurringRuleId +
          '/' +
          item.plannedDate.toISOString().slice(0, 10)
      )
    );
    const plannedIds = new Set(nextPeriodPlanItemsRaw.map((item) => item.id));

    const metricsByPeriodId = new Map(periodMetrics);

    const prevMetrics = prevPeriodRecord
      ? metricsByPeriodId.get(prevPeriodRecord.id)
      : null;
    let previousPeriodMetrics: MonthlyForecastReadModel['previousPeriodMetrics'] =
      null;
    if (prevMetrics) {
      const prevSummary = summarizeJournalLines(prevMetrics.journalLines);
      previousPeriodMetrics = {
        incomeWon: prevSummary.incomeWon,
        expenseWon: prevSummary.expenseWon,
        balanceWon: prevMetrics.closingSnapshot?.cashBalanceWon ?? null
      };
    }

    return {
      targetPeriod,
      basisStatus:
        targetPeriod.status === AccountingPeriodStatus.LOCKED
          ? 'OFFICIAL_LOCKED'
          : 'LIVE_OPERATIONS',
      minimumReserveWon:
        user.settings?.minimumReserveWon == null
          ? null
          : fromPrismaMoneyWon(user.settings.minimumReserveWon),
      monthlySinkingFundWon:
        user.settings?.monthlySinkingFundWon == null
          ? null
          : fromPrismaMoneyWon(user.settings.monthlySinkingFundWon),
      currentFundingBalanceWon,
      targetJournalLines:
        metricsByPeriodId.get(targetPeriod.id)?.journalLines ?? [],
      targetPlanItems: metricsByPeriodId.get(targetPeriod.id)?.planItems ?? [],
      targetClosingSnapshot:
        metricsByPeriodId.get(targetPeriod.id)?.closingSnapshot ?? null,
      ledgerTransactionTypes: ledgerTransactionTypes.reduce<
        Array<{
          id: string;
          flowKind: 'INCOME' | 'EXPENSE' | 'TRANSFER';
        }>
      >((items, item) => {
        if (
          item.flowKind === 'INCOME' ||
          item.flowKind === 'EXPENSE' ||
          item.flowKind === 'TRANSFER'
        ) {
          items.push({
            id: item.id,
            flowKind: item.flowKind
          });
        }

        return items;
      }, []),
      comparisonPeriod: comparisonPeriod
        ? {
            id: comparisonPeriod.id,
            year: comparisonPeriod.year,
            month: comparisonPeriod.month,
            status: comparisonPeriod.status
          }
        : null,
      comparisonClosingSnapshot: comparisonPeriod
        ? (metricsByPeriodId.get(comparisonPeriod.id)?.closingSnapshot ?? null)
        : null,
      trend: trendPeriods.reduce<ForecastTrendPeriodReadModel[]>(
        (items, period) => {
          const metrics = metricsByPeriodId.get(period.id);
          if (metrics) {
            items.push(metrics);
          }

          return items;
        },
        []
      ),
      targetCategoryJournalLines: categoryJournalLines.map((line) => ({
        ...mapForecastJournalLineRecord(line),
        // 별도 수집 거래가 없는 역분개도 원전표와 같은 분류에서 상계한다.
        categoryName:
          line.journalEntry?.sourceCollectedTransaction?.category?.name ??
          line.journalEntry?.reversesJournalEntry?.sourceCollectedTransaction
            ?.category?.name ??
          null
      })),
      targetCategoryPlanItems: categoryPlanItems.map((item) => ({
        ...mapForecastPlanItemRecord(item),
        categoryName: item.category?.name ?? null
      })),
      activeRecurringRules: recurringRules.flatMap((rule) => {
        const flowKind =
          rule.ledgerTransactionType?.flowKind ?? rule.category?.kind;
        if (flowKind !== 'INCOME' && flowKind !== 'EXPENSE') return [];
        const dates = buildPlannedDates(rule, nextStart, nextEnd).filter(
          (date) =>
            !plannedDates.has(rule.id + '/' + date.toISOString().slice(0, 10))
        );
        if (!dates.length) return [];
        return [
          {
            id: rule.id,
            title: rule.title,
            flowKind,
            frequency: rule.frequency,
            amountWon: sumMoneyWon(
              dates.map(() => fromPrismaMoneyWon(rule.amountWon))
            )
          }
        ];
      }),
      activeInsurancePolicies: insurancePolicies
        .filter((policy) => {
          if (policy.linkedRecurringRuleId) return false;
          const start =
            policy.recurringStartDate ??
            (policy.cycle === 'MONTHLY' ? nextStart : policy.renewalDate);
          if (!start) return false;
          return (
            buildPlannedDates(
              {
                startDate: start,
                endDate: policy.maturityDate,
                dayOfMonth: policy.paymentDay,
                frequency: policy.cycle
              },
              nextStart,
              nextEnd
            ).length > 0
          );
        })
        .map((policy) => ({
          id: policy.id,
          provider: policy.provider,
          productName: policy.productName,
          monthlyPremiumWon: fromPrismaMoneyWon(policy.monthlyPremiumWon)
        })),
      nextMonthDebtRepayments: debtRepayments
        .filter(
          (item) =>
            !item.linkedPlanItemId || !plannedIds.has(item.linkedPlanItemId)
        )
        .map((repayment) => ({
          id: repayment.id,
          lenderName: repayment.agreement.lenderName,
          totalAmount: fromPrismaMoneyWon(repayment.totalAmount),
          dueDate: repayment.dueDate
        })),
      nextPeriod: nextPeriodRecord
        ? {
            id: nextPeriodRecord.id,
            year: nextPeriodRecord.year,
            month: nextPeriodRecord.month,
            status: nextPeriodRecord.status
          }
        : null,
      nextPeriodPlanItems: nextPeriodPlanItemsRaw.map(
        mapForecastPlanItemRecord
      ),
      previousPeriodMetrics
    };
  }
}

async function loadClosingSnapshotMetrics(
  prisma: PrismaService,
  periodId: string
): Promise<ForecastClosingSnapshotRecord | null> {
  const snapshot = await prisma.closingSnapshot.findUnique({
    where: {
      periodId
    },
    include: {
      lines: {
        include: {
          accountSubject: {
            select: {
              subjectKind: true
            }
          },
          fundingAccount: {
            select: {
              name: true
            }
          }
        }
      }
    }
  });

  if (!snapshot) {
    return null;
  }

  const cashBalanceWon = snapshot.lines
    .filter(
      (line) =>
        line.accountSubject.subjectKind === 'ASSET' &&
        Boolean(line.fundingAccount)
    )
    .map((line) => fromPrismaMoneyWon(line.balanceAmount));

  return {
    totalAssetAmount: fromPrismaMoneyWon(snapshot.totalAssetAmount),
    totalLiabilityAmount: fromPrismaMoneyWon(snapshot.totalLiabilityAmount),
    periodPnLAmount: fromPrismaMoneyWon(snapshot.periodPnLAmount),
    cashBalanceWon: sumMoneyWon(cashBalanceWon)
  };
}

function mapForecastJournalLineRecord(record: {
  debitAmount: PrismaMoneyLike;
  creditAmount: PrismaMoneyLike;
  accountSubject: ForecastJournalLineRecord['accountSubject'];
}): ForecastJournalLineRecord {
  return {
    ...record,
    debitAmount: fromPrismaMoneyWon(record.debitAmount),
    creditAmount: fromPrismaMoneyWon(record.creditAmount)
  };
}

function mapForecastPlanItemRecord(record: {
  plannedAmount: PrismaMoneyLike;
  status: ForecastPlanItemRecord['status'];
  ledgerTransactionTypeId: string;
}): ForecastPlanItemRecord {
  return {
    ...record,
    plannedAmount: fromPrismaMoneyWon(record.plannedAmount)
  };
}

function dedupePeriods<T extends { id: string }>(periods: T[]) {
  const seen = new Set<string>();

  return periods.filter((period) => {
    if (seen.has(period.id)) {
      return false;
    }

    seen.add(period.id);
    return true;
  });
}
