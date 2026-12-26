import { Injectable } from '@nestjs/common';
import type {
  AuthenticatedUser,
  FundingAccountOverviewAccountItem,
  FundingAccountOverviewBasis,
  FundingAccountOverviewCategoryItem,
  FundingAccountOverviewResponse,
  FundingAccountOverviewTotals,
  FundingAccountOverviewTransactionItem,
  FundingAccountOverviewTrendPoint
} from '@personal-erp/contracts';
import {
  addMoneyWon,
  subtractMoneyWon,
  sumMoneyWon
} from '@personal-erp/money';
import {
  AccountingPeriodStatus,
  CollectedTransactionStatus,
  Prisma,
  type AccountSubjectKind,
  type LedgerTransactionFlowKind
} from '@prisma/client';
import {
  fundingBalanceChange,
  projectCollectedFundingFlows,
  type FundingFlow
} from '../../../common/accounting/funding-account-flow';
import {
  EFFECTIVE_JOURNAL_ENTRY_STATUSES,
  isEffectiveJournalEntryStatus
} from '../../../common/accounting/journal-entry-status';
import { requireCurrentWorkspace } from '../../../common/auth/required-workspace.util';
import {
  fromPrismaMoneyWon,
  type PrismaMoneyLike
} from '../../../common/money/prisma-money';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { mapAccountingPeriodRecordToItem } from '../../accounting-periods/public';
import {
  readWorkspaceFundingAccountLiveBalances,
  type LiveFundingAccountRecord
} from '../../funding-accounts/readers/funding-account-live-balance.reader';
import {
  planMatchInclude,
  type PlanMatch,
  hasPendingMatch
} from '../../reporting/model/reporting-metrics';
import {
  selectTrendPeriods,
  selectOperationalPeriod
} from '../../reporting/model/reporting-period-selection';
import {
  readJournalCategorySources,
  type CategorySource,
  type JournalLink
} from './journal-category-sources';

const periodInclude = Prisma.validator<Prisma.AccountingPeriodInclude>()({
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

type PeriodRecord = Prisma.AccountingPeriodGetPayload<{
  include: typeof periodInclude;
}>;

type BalanceSnapshotLineRecord = {
  fundingAccountId: string | null;
  balanceAmount: PrismaMoneyLike;
};

type CollectedTransactionRecord = {
  id: string;
  periodId: string | null;
  occurredOn: Date;
  title: string;
  amount: PrismaMoneyLike;
  status: CollectedTransactionStatus;
  fundingAccountId: string;
  counterpartyFundingAccountId: string | null;
  fundingAccountDirection: 'INFLOW' | 'OUTFLOW' | null;
  category: {
    name: string;
  } | null;
  ledgerTransactionType: {
    flowKind: LedgerTransactionFlowKind;
  };
  postedJournalEntry: {
    id: string;
    entryNumber: string;
  } | null;
};

type JournalEntryRecord = JournalLink & {
  periodId: string;
  entryNumber: string;
  entryDate: Date;
  sourceKind:
    | 'COLLECTED_TRANSACTION'
    | 'PLAN_SETTLEMENT'
    | 'OPENING_BALANCE'
    | 'CARRY_FORWARD'
    | 'MANUAL_ADJUSTMENT';
  status: 'POSTED' | 'REVERSED' | 'SUPERSEDED';
  memo: string | null;
  lines: Array<{
    id: string;
    accountSubjectId: string;
    fundingAccountId: string | null;
    debitAmount: PrismaMoneyLike;
    creditAmount: PrismaMoneyLike;
    description: string | null;
  }>;
};

type PlanItemRecord = PlanMatch & {
  plannedAmount: PrismaMoneyLike;
  status: 'DRAFT' | 'MATCHED' | 'CONFIRMED' | 'SKIPPED' | 'EXPIRED';
  fundingAccountId: string;
  ledgerTransactionTypeId: string;
};

type AccountMetrics = {
  openingBalanceWon: number;
  liveBalanceWon: number;
  basisClosingBalanceWon: number;
  incomeWon: number;
  expenseWon: number;
  transferInWon: number;
  transferOutWon: number;
  adjustmentWon: number;
  remainingPlannedIncomeWon: number;
  remainingPlannedExpenseWon: number;
  transactionCount: number;
  pendingTransactionCount: number;
  postedTransactionCount: number;
  lastActivityOn: Date | null;
};

type TransactionCounts = Pick<
  AccountMetrics,
  'transactionCount' | 'pendingTransactionCount' | 'postedTransactionCount'
>;

@Injectable()
export class FundingAccountStatusService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(
    user: AuthenticatedUser,
    input?: {
      basis?: string;
      periodId?: string;
      fundingAccountId?: string;
    }
  ): Promise<FundingAccountOverviewResponse | null> {
    const workspace = requireCurrentWorkspace(user);
    // 수집 거래 기준은 월중 운영 판단용이고, 확정 전표 기준은 마감/공식 확인용이다.
    // 같은 화면에서 쓰지만 잔액과 거래 행의 출처가 다르므로 초기에 기준을 고정한다.
    const basis = normalizeBasis(input?.basis);

    const [periods, liveFundingAccounts, ledgerTransactionTypes] =
      await Promise.all([
        this.prisma.accountingPeriod.findMany({
          where: {
            tenantId: workspace.tenantId,
            ledgerId: workspace.ledgerId
          },
          include: periodInclude,
          orderBy: [{ year: 'desc' }, { month: 'desc' }]
        }),
        readWorkspaceFundingAccountLiveBalances(
          this.prisma,
          {
            tenantId: workspace.tenantId,
            ledgerId: workspace.ledgerId
          },
          {
            includeInactive: true
          }
        ),
        this.prisma.ledgerTransactionType.findMany({
          where: {
            tenantId: workspace.tenantId,
            ledgerId: workspace.ledgerId,
            isActive: true
          }
        })
      ]);

    const targetPeriod = selectOperationalPeriod(
      periods,
      input?.periodId
    ) as PeriodRecord | null;

    if (!targetPeriod) {
      return null;
    }

    const accounts = liveFundingAccounts;
    const accountById = new Map(
      accounts.map((account) => [account.id, account])
    );
    const selectedFundingAccountId =
      input?.fundingAccountId && accountById.has(input.fundingAccountId)
        ? input.fundingAccountId
        : null;
    const ledgerTransactionTypeById = new Map(
      ledgerTransactionTypes.map((item) => [item.id, item])
    );

    const [
      accountSubjects,
      targetCollectedTransactions,
      targetJournalEntries,
      targetPlanItems,
      openingBalanceByAccountId,
      closingBalanceByAccountId
    ] = await Promise.all([
      this.prisma.accountSubject.findMany({
        where: {
          tenantId: workspace.tenantId,
          ledgerId: workspace.ledgerId
        },
        select: {
          id: true,
          subjectKind: true
        }
      }),
      this.readCollectedTransactions(workspace, targetPeriod.id),
      this.readJournalEntries(workspace, targetPeriod.id),
      this.prisma.planItem.findMany({
        include: planMatchInclude,
        where: {
          tenantId: workspace.tenantId,
          ledgerId: workspace.ledgerId,
          periodId: targetPeriod.id
        }
      }) as Promise<PlanItemRecord[]>,
      this.readOpeningBalanceByAccountId(targetPeriod.id),
      this.readClosingBalanceByAccountId(targetPeriod.id)
    ]);

    const subjectKindById = new Map(
      accountSubjects.map((subject) => [subject.id, subject.subjectKind])
    );
    const metricsByAccountId = buildInitialMetricsByAccountId(
      accounts,
      openingBalanceByAccountId,
      targetPeriod.id
    );
    const counts = summarizeFundingActivity({
      basis,
      metricsByAccountId,
      selectedFundingAccountId,
      transactions: targetCollectedTransactions,
      journalEntries: targetJournalEntries,
      subjectKindById
    });

    applyRemainingPlanMetrics(
      metricsByAccountId,
      targetPeriod.status === 'LOCKED'
        ? []
        : targetPlanItems.filter(
            (item) => basis === 'POSTED_JOURNALS' || !hasPendingMatch(item)
          ),
      ledgerTransactionTypeById
    );
    finalizeAccountClosingBalances({
      basis,
      accountById,
      targetPeriod,
      metricsByAccountId,
      closingBalanceByAccountId
    });

    const accountItems = accounts.map((account) =>
      buildAccountItem(account, metricsByAccountId.get(account.id))
    );
    const scopedAccountItems = selectedFundingAccountId
      ? accountItems.filter(
          (account) => account.id === selectedFundingAccountId
        )
      : accountItems;
    const totals = buildTotals(
      scopedAccountItems,
      counts,
      selectedFundingAccountId === null
    );
    const [trend, categorySources] = await Promise.all([
      this.buildTrend({
        tenantId: workspace.tenantId,
        ledgerId: workspace.ledgerId,
        periods: selectTrendPeriods(periods, targetPeriod),
        accountById,
        basis,
        selectedFundingAccountId,
        subjectKindById
      }),
      basis === 'POSTED_JOURNALS'
        ? readJournalCategorySources(
            this.prisma,
            workspace,
            targetJournalEntries,
            targetCollectedTransactions
          )
        : undefined
    ]);
    const transactions = buildTransactionRows({
      basis,
      selectedFundingAccountId,
      accountById,
      collectedTransactions: targetCollectedTransactions,
      journalEntries: targetJournalEntries,
      categorySources,
      subjectKindById
    });
    const categoryBreakdown = buildCategoryBreakdown(transactions);

    return {
      period: mapAccountingPeriodRecordToItem(targetPeriod),
      basis,
      selectedFundingAccountId,
      totals,
      accounts: accountItems,
      trend,
      categoryBreakdown,
      transactions,
      warnings: buildWarnings({
        basis,
        period: targetPeriod,
        hasOpeningBalanceSnapshot: openingBalanceByAccountId.size > 0,
        pendingTransactionCount: totals.pendingTransactionCount,
        selectedFundingAccountId,
        selectedFundingAccountName: selectedFundingAccountId
          ? (accountById.get(selectedFundingAccountId)?.name ?? null)
          : null
      })
    };
  }

  private readCollectedTransactions(
    workspace: { tenantId: string; ledgerId: string },
    periodId: string
  ): Promise<CollectedTransactionRecord[]> {
    return this.prisma.collectedTransaction.findMany({
      where: {
        tenantId: workspace.tenantId,
        ledgerId: workspace.ledgerId,
        periodId
      },
      select: {
        id: true,
        periodId: true,
        occurredOn: true,
        title: true,
        amount: true,
        status: true,
        fundingAccountId: true,
        counterpartyFundingAccountId: true,
        fundingAccountDirection: true,
        category: {
          select: {
            name: true
          }
        },
        ledgerTransactionType: {
          select: {
            flowKind: true
          }
        },
        postedJournalEntry: {
          select: {
            id: true,
            entryNumber: true
          }
        }
      },
      orderBy: [{ occurredOn: 'desc' }, { createdAt: 'desc' }]
    }) as Promise<CollectedTransactionRecord[]>;
  }

  private readJournalEntries(
    workspace: { tenantId: string; ledgerId: string },
    periodId: string
  ): Promise<JournalEntryRecord[]> {
    return this.prisma.journalEntry.findMany({
      where: {
        tenantId: workspace.tenantId,
        ledgerId: workspace.ledgerId,
        periodId,
        status: { in: [...EFFECTIVE_JOURNAL_ENTRY_STATUSES] }
      },
      include: {
        lines: true
      },
      orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }]
    }) as Promise<JournalEntryRecord[]>;
  }

  private async readOpeningBalanceByAccountId(periodId: string) {
    const snapshot = await this.prisma.openingBalanceSnapshot.findUnique({
      where: {
        effectivePeriodId: periodId
      }
    });

    if (!snapshot) {
      return new Map<string, number>();
    }

    const lines = (await this.prisma.balanceSnapshotLine.findMany({
      where: {
        openingSnapshotId: snapshot.id
      }
    })) as BalanceSnapshotLineRecord[];

    return groupSnapshotLinesByAccountId(lines);
  }

  private async readClosingBalanceByAccountId(periodId: string) {
    const snapshot = await this.prisma.closingSnapshot.findUnique({
      where: {
        periodId
      }
    });

    if (!snapshot) {
      return new Map<string, number>();
    }

    const lines = (await this.prisma.balanceSnapshotLine.findMany({
      where: {
        closingSnapshotId: snapshot.id
      }
    })) as BalanceSnapshotLineRecord[];

    return groupSnapshotLinesByAccountId(lines);
  }

  private async buildTrend(input: {
    tenantId: string;
    ledgerId: string;
    periods: PeriodRecord[];
    accountById: Map<string, LiveFundingAccountRecord>;
    basis: FundingAccountOverviewBasis;
    selectedFundingAccountId: string | null;
    subjectKindById: Map<string, AccountSubjectKind | undefined>;
  }): Promise<FundingAccountOverviewTrendPoint[]> {
    const points = await Promise.all(
      input.periods.map(async (period) => {
        const metrics = createEmptyMetrics(0);

        if (input.basis === 'COLLECTED_TRANSACTIONS') {
          const transactions = await this.readCollectedTransactions(
            input,
            period.id
          );
          for (const transaction of transactions) {
            for (const flow of projectCollectedFundingFlows(transaction)) {
              if (
                !input.selectedFundingAccountId ||
                flow.fundingAccountId === input.selectedFundingAccountId
              ) {
                applyClassifiedFlow(metrics, flow);
              }
            }
          }
        } else {
          const journalEntries = await this.readJournalEntries(
            input,
            period.id
          );
          for (const journalEntry of journalEntries) {
            for (const flow of projectJournalFundingFlows(
              journalEntry,
              input.subjectKindById
            )) {
              if (
                !input.selectedFundingAccountId ||
                flow.fundingAccountId === input.selectedFundingAccountId
              ) {
                applyClassifiedFlow(metrics, flow);
              }
            }
          }
        }

        const closingBalanceByAccountId =
          await this.readClosingBalanceByAccountId(period.id);
        const closingBalanceWon =
          closingBalanceByAccountId.size === 0
            ? null
            : input.selectedFundingAccountId
              ? (closingBalanceByAccountId.get(
                  input.selectedFundingAccountId
                ) ?? null)
              : sumMoneyWon(
                  [...closingBalanceByAccountId].map(([id, balance]) =>
                    fundingBalanceChange(
                      input.accountById.get(id)?.type ?? 'BANK',
                      balance
                    )
                  )
                );
        const netFlowWon = calculateNetFlow(metrics);

        return {
          periodId: period.id,
          monthLabel: `${period.year}-${String(period.month).padStart(2, '0')}`,
          periodStatus: period.status,
          incomeWon: metrics.incomeWon,
          expenseWon: metrics.expenseWon,
          netFlowWon,
          closingBalanceWon,
          isOfficial: period.status === AccountingPeriodStatus.LOCKED
        };
      })
    );

    return points.reverse();
  }
}

function normalizeBasis(value?: string): FundingAccountOverviewBasis {
  return value === 'POSTED_JOURNALS'
    ? 'POSTED_JOURNALS'
    : 'COLLECTED_TRANSACTIONS';
}

function buildInitialMetricsByAccountId(
  accounts: LiveFundingAccountRecord[],
  openingBalanceByAccountId: Map<string, number>,
  periodId: string
) {
  return new Map(
    accounts.map((account) => [
      account.id,
      createEmptyMetrics(
        openingBalanceByAccountId.get(account.id) ??
          (account.initialPeriodId === periodId
            ? account.initialBalanceWon
            : 0),
        account.balanceWon
      )
    ])
  );
}

function createEmptyMetrics(
  openingBalanceWon = 0,
  liveBalanceWon = 0
): AccountMetrics {
  return {
    openingBalanceWon,
    liveBalanceWon,
    basisClosingBalanceWon: openingBalanceWon,
    incomeWon: 0,
    expenseWon: 0,
    transferInWon: 0,
    transferOutWon: 0,
    adjustmentWon: 0,
    remainingPlannedIncomeWon: 0,
    remainingPlannedExpenseWon: 0,
    transactionCount: 0,
    pendingTransactionCount: 0,
    postedTransactionCount: 0,
    lastActivityOn: null
  };
}

function groupSnapshotLinesByAccountId(lines: BalanceSnapshotLineRecord[]) {
  const grouped = new Map<string, number>();

  for (const line of lines) {
    if (!line.fundingAccountId) {
      continue;
    }

    grouped.set(
      line.fundingAccountId,
      addMoneyWon(
        grouped.get(line.fundingAccountId) ?? 0,
        fromPrismaMoneyWon(line.balanceAmount)
      )
    );
  }

  return grouped;
}

function summarizeFundingActivity(input: {
  basis: FundingAccountOverviewBasis;
  metricsByAccountId: Map<string, AccountMetrics>;
  selectedFundingAccountId: string | null;
  transactions: CollectedTransactionRecord[];
  journalEntries: JournalEntryRecord[];
  subjectKindById: Map<string, AccountSubjectKind | undefined>;
}): TransactionCounts {
  const totals = {
    transactionCount: 0,
    pendingTransactionCount: 0,
    postedTransactionCount: 0
  };
  const collectedBasis = input.basis === 'COLLECTED_TRANSACTIONS';

  // 각 계좌에는 이체 내역을 표시하되, 전체 건수는 원거래 또는 전표 단위로 센다.
  for (const transaction of input.transactions) {
    let inScope = false;
    for (const flow of projectCollectedFundingFlows(transaction)) {
      const metrics = input.metricsByAccountId.get(flow.fundingAccountId);
      if (!metrics) continue;
      if (
        !input.selectedFundingAccountId ||
        flow.fundingAccountId === input.selectedFundingAccountId
      )
        inScope = true;
      applyCollectedTransactionStatusCounters(metrics, transaction.status);
      updateLastActivity(metrics, transaction.occurredOn);
      if (collectedBasis) {
        applyClassifiedFlow(metrics, flow);
        metrics.transactionCount += 1;
      }
    }
    if (inScope) {
      applyCollectedTransactionStatusCounters(totals, transaction.status);
      if (collectedBasis) totals.transactionCount += 1;
    }
  }
  if (collectedBasis) return totals;

  for (const entry of input.journalEntries) {
    const affected = new Set<string>();
    for (const flow of projectJournalFundingFlows(
      entry,
      input.subjectKindById
    )) {
      const metrics = input.metricsByAccountId.get(flow.fundingAccountId);
      if (!metrics) continue;
      applyClassifiedFlow(metrics, flow);
      updateLastActivity(metrics, entry.entryDate);
      if (!affected.has(flow.fundingAccountId)) {
        metrics.transactionCount += 1;
        affected.add(flow.fundingAccountId);
      }
    }
    if (
      input.selectedFundingAccountId
        ? affected.has(input.selectedFundingAccountId)
        : affected.size > 0
    ) {
      totals.transactionCount += 1;
    }
  }
  return totals;
}

function applyCollectedTransactionStatusCounters(
  metrics: TransactionCounts,
  status: CollectedTransactionStatus
) {
  if (
    status === CollectedTransactionStatus.POSTED ||
    status === CollectedTransactionStatus.CORRECTED ||
    status === CollectedTransactionStatus.LOCKED
  ) {
    metrics.postedTransactionCount += 1;
  } else {
    metrics.pendingTransactionCount += 1;
  }
}

type ClassifiedFlow = FundingFlow & { isPrincipal?: boolean };

type JournalFundingFlow = ClassifiedFlow & {
  line: JournalEntryRecord['lines'][number];
};

function projectJournalFundingFlows(
  entry: JournalEntryRecord,
  subjectKindById: Map<string, AccountSubjectKind | undefined>
): JournalFundingFlow[] {
  if (
    !isEffectiveJournalEntryStatus(entry.status) ||
    entry.sourceKind === 'OPENING_BALANCE' ||
    entry.sourceKind === 'CARRY_FORWARD'
  ) {
    return [];
  }

  // 상환 전표의 자금 라인은 원금과 이자·수수료를 합친 한 줄이다.
  // 상대 라인별로 투영하면 순서와 무관하게 역분개도 같은 항목에서 차감된다.
  const counterparts = entry.lines.filter((line) => !line.fundingAccountId);
  const fundingLines = entry.lines.filter((line) => line.fundingAccountId);
  const singleAccountId =
    fundingLines.length === 1 ? fundingLines[0]?.fundingAccountId : null;
  if (
    singleAccountId &&
    counterparts.some(
      (line) => subjectKindById.get(line.accountSubjectId) === 'LIABILITY'
    )
  ) {
    return projectRepaymentFlows(
      singleAccountId,
      counterparts,
      subjectKindById
    );
  }

  // 계좌끼리 이체하거나 카드대금을 결제하면 차변 쪽이 받는 계좌다.
  // 여러 자금수단으로 나누어 결제한 비용을 내부 이체로 분류하지 않는다.
  const internalTransfer =
    counterparts.length === 0 &&
    new Set(entry.lines.map((line) => line.fundingAccountId)).size > 1;
  const counterpart = counterparts[0];
  const counterpartKind =
    counterpart && subjectKindById.get(counterpart.accountSubjectId);
  const flows: JournalFundingFlow[] = [];

  for (const line of fundingLines) {
    const { fundingAccountId } = line;
    const subject = subjectKindById.get(line.accountSubjectId);
    if (!fundingAccountId || !subject) continue;

    const debit = fromPrismaMoneyWon(line.debitAmount);
    const credit = fromPrismaMoneyWon(line.creditAmount);
    if (debit === credit) continue;

    const direction = debit > credit ? 'INFLOW' : 'OUTFLOW';
    const amountWon =
      debit > credit
        ? subtractMoneyWon(debit, credit)
        : subtractMoneyWon(credit, debit);
    let flowKind: LedgerTransactionFlowKind;
    if (internalTransfer) {
      flowKind = 'TRANSFER';
    } else if (counterpartKind === 'INCOME' || counterpartKind === 'EXPENSE') {
      // 역분개는 원래 손익 항목에서 차감한다.
      flowKind = counterpartKind;
    } else if (subject === 'ASSET') {
      flowKind = direction === 'INFLOW' ? 'INCOME' : 'EXPENSE';
    } else if (subject === 'LIABILITY' && direction === 'OUTFLOW') {
      flowKind = 'EXPENSE';
    } else {
      flowKind = direction === 'INFLOW' ? 'TRANSFER' : 'ADJUSTMENT';
    }
    flows.push({ line, fundingAccountId, flowKind, direction, amountWon });
  }
  return flows;
}

function projectRepaymentFlows(
  fundingAccountId: string,
  counterparts: JournalEntryRecord['lines'],
  subjectKindById: Map<string, AccountSubjectKind | undefined>
): JournalFundingFlow[] {
  const flows: JournalFundingFlow[] = [];
  for (const line of counterparts) {
    const kind = subjectKindById.get(line.accountSubjectId);
    const net = subtractMoneyWon(
      fromPrismaMoneyWon(line.creditAmount),
      fromPrismaMoneyWon(line.debitAmount)
    );
    if (net === 0) continue;
    flows.push({
      line,
      fundingAccountId,
      flowKind: kind === 'EXPENSE' || kind === 'INCOME' ? kind : 'ADJUSTMENT',
      isPrincipal: kind === 'LIABILITY',
      direction: net > 0 ? 'INFLOW' : 'OUTFLOW',
      amountWon: Math.abs(net)
    });
  }
  return flows;
}

function classifiedAmountWon(flow: FundingFlow) {
  const reversal =
    (flow.flowKind === 'INCOME' && flow.direction === 'OUTFLOW') ||
    (flow.flowKind === 'EXPENSE' && flow.direction === 'INFLOW');
  return reversal ? subtractMoneyWon(0, flow.amountWon) : flow.amountWon;
}

function applyClassifiedFlow(metrics: AccountMetrics, flow: ClassifiedFlow) {
  if (!flow.direction) return;
  if (flow.isPrincipal) {
    metrics.adjustmentWon =
      flow.direction === 'INFLOW'
        ? addMoneyWon(metrics.adjustmentWon, flow.amountWon)
        : subtractMoneyWon(metrics.adjustmentWon, flow.amountWon);
  } else if (flow.flowKind === 'INCOME') {
    metrics.incomeWon = addMoneyWon(
      metrics.incomeWon,
      classifiedAmountWon(flow)
    );
  } else if (flow.flowKind === 'EXPENSE') {
    metrics.expenseWon = addMoneyWon(
      metrics.expenseWon,
      classifiedAmountWon(flow)
    );
  } else if (flow.direction === 'INFLOW') {
    metrics.transferInWon = addMoneyWon(metrics.transferInWon, flow.amountWon);
  } else {
    metrics.transferOutWon = addMoneyWon(
      metrics.transferOutWon,
      flow.amountWon
    );
  }
}

function applyRemainingPlanMetrics(
  metricsByAccountId: Map<string, AccountMetrics>,
  planItems: PlanItemRecord[],
  ledgerTransactionTypeById: Map<
    string,
    {
      flowKind: LedgerTransactionFlowKind;
    }
  >
) {
  for (const planItem of planItems) {
    if (
      planItem.status === 'CONFIRMED' ||
      planItem.status === 'SKIPPED' ||
      planItem.status === 'EXPIRED'
    ) {
      continue;
    }

    const metrics = metricsByAccountId.get(planItem.fundingAccountId);
    const flowKind = ledgerTransactionTypeById.get(
      planItem.ledgerTransactionTypeId
    )?.flowKind;

    if (!metrics || !flowKind) {
      continue;
    }

    const amountWon = fromPrismaMoneyWon(planItem.plannedAmount);

    if (flowKind === 'INCOME') {
      metrics.remainingPlannedIncomeWon = addMoneyWon(
        metrics.remainingPlannedIncomeWon,
        amountWon
      );
    } else if (flowKind === 'EXPENSE') {
      metrics.remainingPlannedExpenseWon = addMoneyWon(
        metrics.remainingPlannedExpenseWon,
        amountWon
      );
    }
  }
}

function finalizeAccountClosingBalances(input: {
  accountById: Map<string, LiveFundingAccountRecord>;
  basis: FundingAccountOverviewBasis;
  targetPeriod: PeriodRecord;
  metricsByAccountId: Map<string, AccountMetrics>;
  closingBalanceByAccountId: Map<string, number>;
}) {
  for (const [accountId, metrics] of input.metricsByAccountId) {
    const calculatedClosingBalanceWon = addMoneyWon(
      metrics.openingBalanceWon,
      fundingBalanceChange(
        input.accountById.get(accountId)!.type,
        calculateNetFlow(metrics)
      )
    );

    // 잠금된 기간의 확정 전표 기준에서는 마감 스냅샷이 공식 잔액이다.
    // 그 외에는 현재 기준의 flow를 더한 계산 잔액으로 화면을 채운다.
    metrics.basisClosingBalanceWon =
      input.basis === 'POSTED_JOURNALS' &&
      input.targetPeriod.status === AccountingPeriodStatus.LOCKED &&
      input.closingBalanceByAccountId.has(accountId)
        ? (input.closingBalanceByAccountId.get(accountId) ?? 0)
        : calculatedClosingBalanceWon;
  }
}

function calculateNetFlow(metrics: AccountMetrics) {
  return sumMoneyWon([
    subtractMoneyWon(metrics.incomeWon, metrics.expenseWon),
    subtractMoneyWon(metrics.transferInWon, metrics.transferOutWon),
    metrics.adjustmentWon
  ]);
}

function calculateExpectedClosingBalance(
  metrics: AccountMetrics,
  type: LiveFundingAccountRecord['type']
) {
  return addMoneyWon(
    metrics.basisClosingBalanceWon,
    fundingBalanceChange(
      type,
      subtractMoneyWon(
        metrics.remainingPlannedIncomeWon,
        metrics.remainingPlannedExpenseWon
      )
    )
  );
}

function buildAccountItem(
  account: LiveFundingAccountRecord,
  metrics: AccountMetrics = createEmptyMetrics(0, account.balanceWon)
): FundingAccountOverviewAccountItem {
  const netFlowWon = calculateNetFlow(metrics);

  return {
    id: account.id,
    name: account.name,
    type: account.type,
    status: account.status,
    bootstrapStatus: account.bootstrapStatus ?? 'NOT_REQUIRED',
    openingBalanceWon: metrics.openingBalanceWon,
    liveBalanceWon: metrics.liveBalanceWon,
    basisClosingBalanceWon: metrics.basisClosingBalanceWon,
    incomeWon: metrics.incomeWon,
    expenseWon: metrics.expenseWon,
    transferInWon: metrics.transferInWon,
    transferOutWon: metrics.transferOutWon,
    netFlowWon,
    remainingPlannedIncomeWon: metrics.remainingPlannedIncomeWon,
    remainingPlannedExpenseWon: metrics.remainingPlannedExpenseWon,
    expectedClosingBalanceWon: calculateExpectedClosingBalance(
      metrics,
      account.type
    ),
    transactionCount: metrics.transactionCount,
    pendingTransactionCount: metrics.pendingTransactionCount,
    postedTransactionCount: metrics.postedTransactionCount,
    lastActivityOn: metrics.lastActivityOn?.toISOString().slice(0, 10) ?? null
  };
}

function buildTotals(
  scopedAccounts: FundingAccountOverviewAccountItem[],
  counts: TransactionCounts,
  allAccounts: boolean
): FundingAccountOverviewTotals {
  // 전체 자금은 카드 미지급금을 차감한다. 단독 카드 조회는 미지급금의 양수 표시를 유지한다.
  const balance = (
    account: FundingAccountOverviewAccountItem,
    value: number
  ) => (allAccounts ? fundingBalanceChange(account.type, value) : value);
  return {
    fundingAccountCount: scopedAccounts.length,
    activeFundingAccountCount: scopedAccounts.filter(
      (account) => account.status === 'ACTIVE'
    ).length,
    openingBalanceWon: sumMoneyWon(
      scopedAccounts.map((account) =>
        balance(account, account.openingBalanceWon)
      )
    ),
    liveBalanceWon: sumMoneyWon(
      scopedAccounts.map((account) => balance(account, account.liveBalanceWon))
    ),
    basisClosingBalanceWon: sumMoneyWon(
      scopedAccounts.map((account) =>
        balance(account, account.basisClosingBalanceWon)
      )
    ),
    incomeWon: sumMoneyWon(scopedAccounts.map((account) => account.incomeWon)),
    expenseWon: sumMoneyWon(
      scopedAccounts.map((account) => account.expenseWon)
    ),
    transferInWon: sumMoneyWon(
      scopedAccounts.map((account) => account.transferInWon)
    ),
    transferOutWon: sumMoneyWon(
      scopedAccounts.map((account) => account.transferOutWon)
    ),
    netFlowWon: sumMoneyWon(
      scopedAccounts.map((account) => account.netFlowWon)
    ),
    remainingPlannedIncomeWon: sumMoneyWon(
      scopedAccounts.map((account) => account.remainingPlannedIncomeWon)
    ),
    remainingPlannedExpenseWon: sumMoneyWon(
      scopedAccounts.map((account) => account.remainingPlannedExpenseWon)
    ),
    expectedClosingBalanceWon: sumMoneyWon(
      scopedAccounts.map((account) =>
        balance(account, account.expectedClosingBalanceWon)
      )
    ),
    ...counts
  };
}

function buildTransactionRows(input: {
  basis: FundingAccountOverviewBasis;
  selectedFundingAccountId: string | null;
  accountById: Map<string, LiveFundingAccountRecord>;
  collectedTransactions: CollectedTransactionRecord[];
  journalEntries: JournalEntryRecord[];
  categorySources: ReadonlyMap<string, CategorySource | undefined> | undefined;
  subjectKindById: Map<string, AccountSubjectKind | undefined>;
}): FundingAccountOverviewTransactionItem[] {
  const rows: FundingAccountOverviewTransactionItem[] = [];
  if (input.basis === 'COLLECTED_TRANSACTIONS') {
    for (const transaction of input.collectedTransactions) {
      for (const flow of projectCollectedFundingFlows(transaction)) {
        const { fundingAccountId } = flow;
        const account = input.accountById.get(fundingAccountId);
        if (
          !account ||
          (input.selectedFundingAccountId &&
            fundingAccountId !== input.selectedFundingAccountId)
        )
          continue;
        rows.push({
          id:
            fundingAccountId === transaction.fundingAccountId
              ? transaction.id
              : `${transaction.id}:${fundingAccountId}`,
          businessDate: transaction.occurredOn.toISOString().slice(0, 10),
          title: transaction.title,
          fundingAccountId,
          fundingAccountName: account.name,
          flowKind: flow.flowKind,
          amountWon: flow.amountWon,
          categoryName: transaction.category?.name ?? null,
          status: transaction.status,
          sourceKind: 'COLLECTED_TRANSACTION',
          journalEntryId: transaction.postedJournalEntry?.id ?? null,
          journalEntryNumber:
            transaction.postedJournalEntry?.entryNumber ?? null
        });
      }
    }
    return rows;
  }

  const collectedById = new Map(
    input.collectedTransactions.map((transaction) => [
      transaction.id,
      transaction
    ])
  );

  for (const journalEntry of input.journalEntries) {
    const sourceTransaction = journalEntry.sourceCollectedTransactionId
      ? (collectedById.get(journalEntry.sourceCollectedTransactionId) ?? null)
      : null;
    const categorySource = input.categorySources?.get(journalEntry.id);

    for (const flow of projectJournalFundingFlows(
      journalEntry,
      input.subjectKindById
    )) {
      const { line, fundingAccountId } = flow;
      const account = input.accountById.get(fundingAccountId);
      if (
        !account ||
        (input.selectedFundingAccountId &&
          fundingAccountId !== input.selectedFundingAccountId)
      )
        continue;

      rows.push({
        id: `${journalEntry.id}:${line.id}`,
        businessDate: journalEntry.entryDate.toISOString().slice(0, 10),
        title:
          (!line.fundingAccountId ? line.description : null) ??
          sourceTransaction?.title ??
          line.description ??
          journalEntry.memo ??
          journalEntry.entryNumber,
        fundingAccountId,
        fundingAccountName: account.name,
        flowKind: flow.flowKind,
        amountWon:
          flow.isPrincipal && journalEntry.reversesJournalEntryId
            ? subtractMoneyWon(0, flow.amountWon)
            : classifiedAmountWon(flow),
        categoryName:
          categorySource?.ledgerTransactionType.flowKind === flow.flowKind
            ? (categorySource.category?.name ?? null)
            : null,
        status: journalEntry.status,
        sourceKind: journalEntry.sourceKind,
        journalEntryId: journalEntry.id,
        journalEntryNumber: journalEntry.entryNumber
      });
    }
  }

  return rows.sort((left, right) =>
    left.businessDate === right.businessDate
      ? left.title.localeCompare(right.title)
      : right.businessDate.localeCompare(left.businessDate)
  );
}

function buildCategoryBreakdown(
  transactions: FundingAccountOverviewTransactionItem[]
): FundingAccountOverviewCategoryItem[] {
  // 이미 선택 계좌와 집계 기준이 적용된 목록을 사용한다. 분할 결제는 전표 하나로 센다.
  const grouped = new Map<string, FundingAccountOverviewCategoryItem>();
  const counted = new Set<string>();
  for (const transaction of transactions) {
    const { flowKind, amountWon } = transaction;
    if (flowKind !== 'INCOME' && flowKind !== 'EXPENSE') continue;

    const categoryName = transaction.categoryName ?? '미분류';
    const key = `${flowKind}:${categoryName}`;
    const item = grouped.get(key) ?? {
      categoryName,
      flowKind,
      amountWon: 0,
      transactionCount: 0
    };
    item.amountWon = addMoneyWon(item.amountWon, amountWon);
    const transactionKey = `${key}:${transaction.journalEntryId ?? transaction.id}`;
    if (!counted.has(transactionKey)) {
      item.transactionCount += 1;
      counted.add(transactionKey);
    }
    grouped.set(key, item);
  }

  return [...grouped.values()]
    .filter((item) => item.amountWon !== 0)
    .sort((left, right) => {
      const difference = subtractMoneyWon(
        Math.abs(right.amountWon),
        Math.abs(left.amountWon)
      );
      return difference || left.categoryName.localeCompare(right.categoryName);
    })
    .slice(0, 8);
}

function buildWarnings(input: {
  basis: FundingAccountOverviewBasis;
  period: PeriodRecord;
  hasOpeningBalanceSnapshot: boolean;
  pendingTransactionCount: number;
  selectedFundingAccountId: string | null;
  selectedFundingAccountName: string | null;
}) {
  const warnings: string[] = [];
  const monthLabel = `${input.period.year}-${String(input.period.month).padStart(2, '0')}`;

  if (
    input.basis === 'POSTED_JOURNALS' &&
    input.period.status !== AccountingPeriodStatus.LOCKED
  ) {
    warnings.push(
      `${monthLabel}은(는) 아직 잠금 전 기간이라 확정 전표 기준 수치는 현재까지의 유효 전표와 역분개를 반영합니다.`
    );
  }

  if (input.basis === 'POSTED_JOURNALS' && input.pendingTransactionCount > 0) {
    warnings.push(
      `아직 전표로 확정되지 않은 수집 거래 ${input.pendingTransactionCount}건은 공식 기준 합계에서 제외됩니다.`
    );
  }

  if (!input.hasOpeningBalanceSnapshot) {
    warnings.push(
      '선택한 기간에 오프닝 잔액 스냅샷이 없어 해당 기간에 등록한 기초금액을 사용합니다.'
    );
  }

  if (input.selectedFundingAccountId && input.selectedFundingAccountName) {
    warnings.push(
      `${input.selectedFundingAccountName} 자금수단만 필터링한 통계입니다. 전체 합계와 비교할 때 범위를 구분해 주세요.`
    );
  }

  return warnings;
}

function updateLastActivity(metrics: AccountMetrics, activityDate: Date) {
  if (
    !metrics.lastActivityOn ||
    activityDate.getTime() > metrics.lastActivityOn.getTime()
  ) {
    metrics.lastActivityOn = activityDate;
  }
}
