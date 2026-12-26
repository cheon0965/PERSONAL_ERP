import {
  addMoneyWon,
  subtractMoneyWon,
  sumMoneyWon
} from '@personal-erp/money';
import {
  CollectedTransactionStatus,
  JournalEntrySourceKind
} from '@prisma/client';
import {
  fundingBalanceChange,
  projectCollectedFundingFlows
} from '../../../common/accounting/funding-account-flow';
import {
  EFFECTIVE_JOURNAL_ENTRY_STATUSES,
  isEffectiveJournalEntryStatus
} from '../../../common/accounting/journal-entry-status';
import {
  fromPrismaMoneyWon,
  type PrismaMoneyLike
} from '../../../common/money/prisma-money';
import { PrismaService } from '../../../common/prisma/prisma.service';

type WorkspaceScope = {
  tenantId: string;
  ledgerId: string;
};

type FundingAccountRecord = {
  id: string;
  name: string;
  type: 'BANK' | 'CASH' | 'CARD';
  balanceWon: PrismaMoneyLike;
  sortOrder: number;
  status: 'ACTIVE' | 'INACTIVE' | 'CLOSED';
  bootstrapStatus?: 'NOT_REQUIRED' | 'PENDING' | 'COMPLETED';
};

export type LiveFundingAccountRecord = Omit<
  FundingAccountRecord,
  'balanceWon'
> & {
  initialBalanceWon: number;
  initialPeriodId: string | null;
  balanceWon: number;
};

type FundingAccountBalanceReadClient = Pick<
  PrismaService,
  | 'account'
  | 'accountingPeriod'
  | 'openingBalanceSnapshot'
  | 'closingSnapshot'
  | 'balanceSnapshotLine'
  | 'collectedTransaction'
  | 'journalEntry'
  | 'accountSubject'
>;

type FundingBalanceAnchor = {
  source: 'SNAPSHOT_OPENING' | 'SNAPSHOT_CLOSING';
  balanceWon: number;
  moment: Date;
};

const LIVE_BALANCE_TRANSACTION_STATUSES = new Set<CollectedTransactionStatus>([
  CollectedTransactionStatus.COLLECTED,
  CollectedTransactionStatus.REVIEWED,
  CollectedTransactionStatus.READY_TO_POST
]);

/** 계좌별 기초액에 유효 전표와 미확정 수집 거래의 증감을 한 번씩 더한다. */
export async function readWorkspaceFundingAccountLiveBalances(
  client: FundingAccountBalanceReadClient,
  scope: WorkspaceScope,
  input?: {
    includeInactive?: boolean;
    before?: Date;
  }
): Promise<LiveFundingAccountRecord[]> {
  const accounts = (await client.account.findMany({
    where: {
      tenantId: scope.tenantId,
      ledgerId: scope.ledgerId,
      ...(input?.includeInactive ? {} : { status: 'ACTIVE' })
    },
    orderBy: input?.includeInactive
      ? [{ status: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }]
      : [{ sortOrder: 'asc' }, { name: 'asc' }]
  })) as FundingAccountRecord[];

  if (accounts.length === 0) {
    return [];
  }

  const accountIds = new Set(accounts.map((account) => account.id));

  const [periods, accountSubjects, collectedTransactions, journalEntries] =
    await Promise.all([
      client.accountingPeriod.findMany({
        where: {
          tenantId: scope.tenantId,
          ledgerId: scope.ledgerId
        },
        orderBy: [{ year: 'desc' }, { month: 'desc' }]
      }),
      client.accountSubject.findMany({
        where: {
          tenantId: scope.tenantId,
          ledgerId: scope.ledgerId
        },
        select: {
          id: true,
          subjectKind: true
        }
      }),
      client.collectedTransaction.findMany({
        where: {
          tenantId: scope.tenantId,
          ledgerId: scope.ledgerId,
          status: {
            in: [...LIVE_BALANCE_TRANSACTION_STATUSES]
          }
        },
        select: {
          id: true,
          fundingAccountId: true,
          counterpartyFundingAccountId: true,
          fundingAccountDirection: true,
          occurredOn: true,
          amount: true,
          status: true,
          ledgerTransactionType: {
            select: {
              flowKind: true
            }
          },
          postedJournalEntry: {
            select: {
              id: true
            }
          }
        }
      }),
      client.journalEntry.findMany({
        where: {
          tenantId: scope.tenantId,
          ledgerId: scope.ledgerId,
          status: { in: [...EFFECTIVE_JOURNAL_ENTRY_STATUSES] }
        },
        include: {
          lines: true
        },
        orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }]
      })
    ]);

  const accountSubjectKindById = new Map(
    accountSubjects.map((subject) => [subject.id, subject.subjectKind])
  );

  const snapshotAnchorByAccountId = await buildSnapshotAnchorByAccountId(
    client,
    periods.filter(
      (period) => !input?.before || period.startDate < input.before
    ),
    accountIds
  );

  // 등록 시 저장한 초기액과 같은 금액의 기초전표가 있으면 전표의 유효일과
  // 금액을 사용한다. 더 최근의 계좌별 스냅샷이 있으면 그 금액이 우선한다.
  const futureOpeningIds = new Set<string>();
  const initialByAccountId = new Map<
    string,
    { periodId: string; moment: Date; balanceWon: number }
  >();
  for (const entry of journalEntries) {
    if (
      entry.sourceKind !== JournalEntrySourceKind.OPENING_BALANCE ||
      !isEffectiveJournalEntryStatus(entry.status)
    ) {
      continue;
    }
    for (const line of entry.lines) {
      const id = line.fundingAccountId;
      const subjectKind = accountSubjectKindById.get(line.accountSubjectId);
      if (!id || !accountIds.has(id) || !subjectKind) {
        continue;
      }
      if (input?.before && entry.entryDate >= input.before) {
        futureOpeningIds.add(id);
        continue;
      }
      const previous = initialByAccountId.get(id);
      const delta = projectFundingBalanceJournalDelta({
        subjectKind,
        debitAmount: fromPrismaMoneyWon(line.debitAmount),
        creditAmount: fromPrismaMoneyWon(line.creditAmount)
      });
      initialByAccountId.set(id, {
        periodId: entry.periodId,
        moment: entry.entryDate,
        balanceWon:
          previous?.periodId === entry.periodId
            ? addMoneyWon(previous.balanceWon, delta)
            : delta
      });
    }
  }

  const balanceByAccountId = new Map<string, number>();
  const effectiveDateByAccountId = new Map<string, Date>();
  for (const account of accounts) {
    const snapshot = snapshotAnchorByAccountId.get(account.id);
    const initial = initialByAccountId.get(account.id);
    const anchor =
      snapshot && (!initial || snapshot.moment >= initial.moment)
        ? snapshot
        : initial;
    balanceByAccountId.set(
      account.id,
      anchor?.balanceWon ??
        (futureOpeningIds.has(account.id)
          ? 0
          : fromPrismaMoneyWon(account.balanceWon))
    );
    if (anchor) effectiveDateByAccountId.set(account.id, anchor.moment);
  }

  // endDate는 다음 달 1일이므로 마감일 경계에 걸리는 당일 거래도 포함한다.
  function applyDelta(accountId: string, date: Date, delta: number) {
    const balance = balanceByAccountId.get(accountId);
    const effectiveDate = effectiveDateByAccountId.get(accountId);
    if (
      (input?.before && date >= input.before) ||
      balance === undefined ||
      (effectiveDate && date < effectiveDate)
    )
      return;
    balanceByAccountId.set(accountId, addMoneyWon(balance, delta));
  }

  for (const entry of journalEntries) {
    if (
      !isEffectiveJournalEntryStatus(entry.status) ||
      entry.sourceKind === JournalEntrySourceKind.OPENING_BALANCE ||
      entry.sourceKind === JournalEntrySourceKind.CARRY_FORWARD
    ) {
      continue;
    }
    for (const line of entry.lines) {
      const subjectKind = accountSubjectKindById.get(line.accountSubjectId);
      if (!line.fundingAccountId || !subjectKind) continue;
      applyDelta(
        line.fundingAccountId,
        entry.entryDate,
        projectFundingBalanceJournalDelta({
          subjectKind,
          debitAmount: fromPrismaMoneyWon(line.debitAmount),
          creditAmount: fromPrismaMoneyWon(line.creditAmount)
        })
      );
    }
  }

  const typeById = new Map(
    accounts.map((account) => [account.id, account.type])
  );
  for (const transaction of collectedTransactions) {
    if (
      transaction.postedJournalEntry?.id ||
      !LIVE_BALANCE_TRANSACTION_STATUSES.has(transaction.status)
    )
      continue;
    for (const flow of projectCollectedFundingFlows(transaction)) {
      const type = typeById.get(flow.fundingAccountId);
      if (!type || !flow.direction) continue;
      const netFlowWon =
        flow.direction === 'INFLOW'
          ? flow.amountWon
          : subtractMoneyWon(0, flow.amountWon);
      applyDelta(
        flow.fundingAccountId,
        transaction.occurredOn,
        fundingBalanceChange(type, netFlowWon)
      );
    }
  }

  return accounts.map((account) => {
    const initial = initialByAccountId.get(account.id);
    return {
      ...account,
      balanceWon: balanceByAccountId.get(account.id) ?? 0,
      initialBalanceWon:
        initial?.balanceWon ?? fromPrismaMoneyWon(account.balanceWon),
      initialPeriodId: initial?.periodId ?? periods.at(-1)?.id ?? null
    };
  });
}

export async function readWorkspaceCurrentFundingBalanceWon(
  client: FundingAccountBalanceReadClient,
  scope: WorkspaceScope,
  before: Date
) {
  const accounts = await readWorkspaceFundingAccountLiveBalances(
    client,
    scope,
    {
      includeInactive: true,
      before
    }
  );

  // 카드 잔액은 미지급금이다. 마감 스냅샷과 같은 현금 기준을 사용한다.
  return sumMoneyWon(
    accounts
      .filter((account) => account.type !== 'CARD')
      .map((account) => account.balanceWon)
  );
}

async function buildSnapshotAnchorByAccountId(
  client: FundingAccountBalanceReadClient,
  periods: Array<{
    id: string;
    startDate: Date;
    endDate: Date;
    status: string;
  }>,
  accountIds: Set<string>
) {
  const anchors = new Map<string, FundingBalanceAnchor>();

  // 가장 최근 스냅샷을 계좌별 기준점으로 삼는다. 모든 계좌의 기준점을 찾으면
  // 더 오래된 기간은 볼 필요가 없어 반복을 중단한다.
  for (const period of periods) {
    if (period.status === 'LOCKED') {
      const closingSnapshot = await client.closingSnapshot.findUnique({
        where: {
          periodId: period.id
        }
      });

      if (closingSnapshot) {
        const closingLines = await client.balanceSnapshotLine.findMany({
          where: {
            closingSnapshotId: closingSnapshot.id
          }
        });

        applySnapshotAnchors({
          anchors,
          lines: closingLines,
          moment: period.endDate,
          source: 'SNAPSHOT_CLOSING',
          accountIds
        });
      }
    }

    const openingSnapshot = await client.openingBalanceSnapshot.findUnique({
      where: {
        effectivePeriodId: period.id
      }
    });

    if (openingSnapshot) {
      const openingLines = await client.balanceSnapshotLine.findMany({
        where: {
          openingSnapshotId: openingSnapshot.id
        }
      });

      applySnapshotAnchors({
        anchors,
        lines: openingLines,
        moment: period.startDate,
        source: 'SNAPSHOT_OPENING',
        accountIds
      });
    }

    if (anchors.size >= accountIds.size) {
      break;
    }
  }

  return anchors;
}

function applySnapshotAnchors(input: {
  anchors: Map<string, FundingBalanceAnchor>;
  lines: Array<{
    fundingAccountId: string | null;
    balanceAmount: PrismaMoneyLike;
  }>;
  moment: Date;
  source: FundingBalanceAnchor['source'];
  accountIds: Set<string>;
}) {
  const groupedBalanceByAccountId = new Map<string, number>();

  for (const line of input.lines) {
    if (
      !line.fundingAccountId ||
      !input.accountIds.has(line.fundingAccountId) ||
      input.anchors.has(line.fundingAccountId)
    ) {
      continue;
    }

    groupedBalanceByAccountId.set(
      line.fundingAccountId,
      addMoneyWon(
        groupedBalanceByAccountId.get(line.fundingAccountId) ?? 0,
        fromPrismaMoneyWon(line.balanceAmount)
      )
    );
  }

  for (const [fundingAccountId, balanceWon] of groupedBalanceByAccountId) {
    input.anchors.set(fundingAccountId, {
      source: input.source,
      balanceWon,
      moment: input.moment
    });
  }
}

function projectFundingBalanceJournalDelta(input: {
  subjectKind: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE';
  debitAmount: number;
  creditAmount: number;
}) {
  switch (input.subjectKind) {
    case 'LIABILITY':
    case 'EQUITY':
    case 'INCOME':
      return subtractMoneyWon(input.creditAmount, input.debitAmount);
    case 'ASSET':
    case 'EXPENSE':
    default:
      return subtractMoneyWon(input.debitAmount, input.creditAmount);
  }
}
