import assert from 'node:assert/strict';
import test from 'node:test';
import type { FundingAccountOverviewResponse } from '@personal-erp/contracts';
import {
  AccountingPeriodStatus,
  AuditActorType,
  CollectedTransactionStatus,
  PlanItemStatus
} from '@prisma/client';
import { createRequestTestContext } from '../../support/request-api/index';

test('GET /funding-account-status/summary returns scoped account metrics for the selected period and account', async () => {
  const context = await createRequestTestContext();

  try {
    seedFundingAccountStatusFixture(context);

    const response = await context.request(
      '/funding-account-status/summary?periodId=period-funding-open-1&fundingAccountId=acc-1&basis=COLLECTED_TRANSACTIONS',
      {
        headers: context.authHeaders()
      }
    );

    const body = response.body as FundingAccountOverviewResponse;
    const selectedAccount = body.accounts.find(
      (account) => account.id === 'acc-1'
    );

    assert.equal(response.status, 200);
    assert.equal(body.period.id, 'period-funding-open-1');
    assert.equal(body.basis, 'COLLECTED_TRANSACTIONS');
    assert.equal(body.selectedFundingAccountId, 'acc-1');
    assert.equal(body.totals.fundingAccountCount, 1);
    assert.equal(body.totals.openingBalanceWon, 2_000_000);
    assert.equal(body.totals.incomeWon, 3_000_000);
    assert.equal(body.totals.expenseWon, 84_000);
    assert.equal(body.totals.netFlowWon, 2_916_000);
    assert.equal(body.totals.basisClosingBalanceWon, 4_916_000);
    assert.equal(body.totals.remainingPlannedExpenseWon, 75_000);
    assert.equal(body.totals.expectedClosingBalanceWon, 4_841_000);
    assert.equal(body.totals.transactionCount, 2);
    assert.equal(body.totals.pendingTransactionCount, 1);
    assert.equal(body.totals.postedTransactionCount, 1);
    assert.equal(selectedAccount?.name, 'Main checking');
    assert.equal(selectedAccount?.lastActivityOn, '2026-03-25');
    assert.deepEqual(
      body.transactions.map((transaction) => transaction.id),
      ['ctx-seed-1', 'ctx-seed-2']
    );
    assert.equal(
      body.transactions.some(
        (transaction) => transaction.fundingAccountId !== 'acc-1'
      ),
      false
    );
    assert.equal(
      body.categoryBreakdown.some(
        (category) => category.categoryName === 'Other category'
      ),
      false
    );
    assert.equal(
      body.warnings.some((warning) => warning.includes('Main checking')),
      true
    );
  } finally {
    await context.close();
  }
});

type RequestContext = Awaited<ReturnType<typeof createRequestTestContext>>;

async function readPostedSummary(
  context: RequestContext,
  periodId: string,
  accountId?: string
) {
  const params = new URLSearchParams({ periodId, basis: 'POSTED_JOURNALS' });
  if (accountId) params.set('fundingAccountId', accountId);
  const response = await context.request(
    `/funding-account-status/summary?${params}`,
    {
      headers: context.authHeaders()
    }
  );
  assert.equal(response.status, 200);
  return response.body as FundingAccountOverviewResponse;
}

async function confirmFuelExpense(context: RequestContext) {
  seedFundingAccountStatusFixture(context);
  const response = await context.request(
    '/collected-transactions/ctx-seed-2/confirm',
    {
      method: 'POST',
      headers: context.authHeaders()
    }
  );
  assert.equal(response.status, 201);
  return (response.body as { id: string }).id;
}

test('posted categories and rows use the corrected split amounts and net a same-period reversal', async () => {
  const context = await createRequestTestContext();
  try {
    const originalId = await confirmFuelExpense(context);
    const periodId = 'period-funding-open-1';
    const correction = await context.request(
      `/journal-entries/${originalId}/correct`,
      {
        method: 'POST',
        headers: context.authHeaders(),
        body: {
          entryDate: '2026-03-25',
          reason: 'Split fuel between two accounts.',
          lines: [
            {
              accountSubjectId: 'as-1-5100',
              debitAmount: 60_000,
              creditAmount: 0
            },
            {
              accountSubjectId: 'as-1-1010',
              fundingAccountId: 'acc-1',
              debitAmount: 0,
              creditAmount: 20_000
            },
            {
              accountSubjectId: 'as-1-1010',
              fundingAccountId: 'acc-1b',
              debitAmount: 0,
              creditAmount: 40_000
            }
          ]
        }
      }
    );
    assert.equal(correction.status, 201);

    const summary = await readPostedSummary(context, periodId);
    assert.equal(summary.totals.expenseWon, 60_000);
    assert.deepEqual(summary.categoryBreakdown, [
      {
        categoryName: 'Fuel',
        flowKind: 'EXPENSE',
        amountWon: 60_000,
        transactionCount: 1
      }
    ]);
    const savings = await readPostedSummary(context, periodId, 'acc-1b');
    assert.equal(savings.totals.expenseWon, 40_000);
    assert.equal(savings.categoryBreakdown[0]?.amountWon, 40_000);
    assert.equal(savings.transactions[0]?.categoryName, 'Fuel');

    const correctedId = (correction.body as { id: string }).id;
    const reversal = await context.request(
      `/journal-entries/${correctedId}/reverse`,
      {
        method: 'POST',
        headers: context.authHeaders(),
        body: { entryDate: '2026-03-28', reason: 'Cancel fuel purchase.' }
      }
    );
    assert.equal(reversal.status, 201);
    const net = await readPostedSummary(context, periodId);
    assert.equal(net.totals.expenseWon, 0);
    assert.deepEqual(net.categoryBreakdown, []);
    assert.deepEqual(
      net.transactions.map((row) => row.amountWon).sort((a, b) => a - b),
      [-40_000, -20_000, 20_000, 40_000]
    );
  } finally {
    await context.close();
  }
});

test('a later reversal inherits the source category and affects only its own month', async () => {
  const context = await createRequestTestContext();
  try {
    const originalId = await confirmFuelExpense(context);
    const march = context.state.accountingPeriods.find(
      (item) => item.id === 'period-funding-open-1'
    );
    assert.ok(march);
    context.state.accountingPeriods.push({
      ...march,
      id: 'april',
      month: 4,
      startDate: new Date('2026-04-01T00:00:00.000Z'),
      endDate: new Date('2026-05-01T00:00:00.000Z'),
      openedAt: new Date('2026-04-01T00:00:00.000Z')
    });
    march.status = AccountingPeriodStatus.LOCKED;
    march.lockedAt = new Date('2026-03-31T15:00:00.000Z');
    const reversal = await context.request(
      `/journal-entries/${originalId}/reverse`,
      {
        method: 'POST',
        headers: context.authHeaders(),
        body: { entryDate: '2026-04-02', reason: 'Cancel March fuel purchase.' }
      }
    );
    assert.equal(reversal.status, 201);

    const previous = await readPostedSummary(context, march.id);
    assert.equal(previous.totals.expenseWon, 84_000);
    assert.equal(previous.categoryBreakdown[0]?.amountWon, 84_000);
    const current = await readPostedSummary(context, 'april');
    assert.equal(current.totals.expenseWon, -84_000);
    assert.deepEqual(current.categoryBreakdown, [
      {
        categoryName: 'Fuel',
        flowKind: 'EXPENSE',
        amountWon: -84_000,
        transactionCount: 1
      }
    ]);
    assert.equal(current.transactions[0]?.amountWon, -84_000);
    assert.equal(current.transactions[0]?.categoryName, 'Fuel');
  } finally {
    await context.close();
  }
});

function addPostedEntry(
  context: RequestContext,
  id: string,
  lines: Array<
    [
      subject: string,
      accountId: string | null,
      debit: number,
      credit: number,
      description?: string
    ]
  >
) {
  const date = new Date('2026-03-25T00:00:00.000Z');
  context.state.journalEntries.push({
    id,
    tenantId: 'tenant-1',
    ledgerId: 'ledger-1',
    periodId: 'period-funding-open-1',
    entryNumber: id,
    entryDate: date,
    sourceKind: 'MANUAL_ADJUSTMENT',
    sourceCollectedTransactionId: null,
    status: 'POSTED',
    memo: id,
    createdByActorType: AuditActorType.TENANT_MEMBERSHIP,
    createdByMembershipId: 'membership-1',
    createdAt: date,
    updatedAt: date,
    lines: lines.map(
      (
        [subject, fundingAccountId, debitAmount, creditAmount, description],
        index
      ) => ({
        id: `${id}-${index}`,
        lineNumber: index + 1,
        accountSubjectId: `as-1-${subject}`,
        fundingAccountId,
        debitAmount,
        creditAmount,
        description: description ?? null
      })
    )
  });
}

for (const charges of [0, 6_000]) {
  test(`posted loan repayment with ${charges} won in charges affects cash by the full amount and expenses only by charges`, async () => {
    const context = await createRequestTestContext();
    try {
      seedFundingAccountStatusFixture(context);
      const liability = context.state.accountSubjects.find(
        (subject) => subject.id === 'as-1-2100'
      );
      assert.ok(liability);
      context.state.accountSubjects.push({
        ...liability,
        id: 'as-1-2200',
        code: '2200',
        name: '차입금'
      });
      const period = 'period-funding-open-1';
      const amount = 100_000 + charges;
      addPostedEntry(
        context,
        'repayment',
        charges === 0
          ? [
              ['2200', null, 100_000, 0, '원금 상환'],
              ['1010', 'acc-1', 0, amount]
            ]
          : [
              ['5100', null, 5_000, 0, '이자'],
              ['2200', null, 100_000, 0, '원금 상환'],
              ['5100', null, 1_000, 0, '수수료'],
              ['1010', 'acc-1', 0, amount]
            ]
      );
      const summary = await readPostedSummary(context, period, 'acc-1');
      const { totals, categoryBreakdown, transactions } = summary;
      assert.equal(totals.expenseWon, charges);
      assert.equal(totals.incomeWon, 0);
      assert.equal(totals.transferInWon, 0);
      assert.equal(totals.transferOutWon, 0);
      assert.equal(totals.netFlowWon, -amount);
      assert.equal(totals.basisClosingBalanceWon, 2_000_000 - amount);
      assert.equal(totals.transactionCount, 1);
      assert.equal(
        summary.accounts.find((account) => account.id === 'acc-1')
          ?.transactionCount,
        1
      );
      const trend = summary.trend.find((point) => point.periodId === period);
      assert.equal(trend?.expenseWon, charges);
      assert.equal(trend?.netFlowWon, -amount);
      assert.equal(
        transactions.find((row) => row.flowKind === 'ADJUSTMENT')?.amountWon,
        100_000
      );
      assert.equal(
        new Set(transactions.map((row) => row.id)).size,
        transactions.length
      );
      assert.deepEqual(
        categoryBreakdown,
        charges
          ? [
              {
                categoryName: '미분류',
                flowKind: 'EXPENSE',
                amountWon: charges,
                transactionCount: 1
              }
            ]
          : []
      );

      const reversal = await context.request(
        '/journal-entries/repayment/reverse',
        {
          method: 'POST',
          headers: context.authHeaders(),
          body: { entryDate: '2026-03-28', reason: 'Cancel repayment.' }
        }
      );
      assert.equal(reversal.status, 201);
      const net = await readPostedSummary(context, period, 'acc-1');
      assert.equal(net.totals.incomeWon, 0);
      assert.equal(net.totals.expenseWon, 0);
      assert.equal(net.totals.transferInWon, 0);
      assert.equal(net.totals.transferOutWon, 0);
      assert.equal(net.totals.netFlowWon, 0);
      assert.equal(net.totals.basisClosingBalanceWon, 2_000_000);
      assert.deepEqual(net.categoryBreakdown, []);
      assert.deepEqual(
        net.transactions
          .filter((row) => row.flowKind === 'ADJUSTMENT')
          .map((row) => row.amountWon)
          .sort((a, b) => a - b),
        [-100_000, 100_000]
      );
      assert.deepEqual(
        net.transactions
          .filter((row) => row.flowKind === 'EXPENSE')
          .map((row) => row.amountWon)
          .sort((a, b) => a - b),
        charges ? [-5_000, -1_000, 1_000, 5_000] : []
      );
    } finally {
      await context.close();
    }
  });
}

test('posted bank transfers and card payments remain internal, while card purchases increase expenses', async () => {
  const context = await createRequestTestContext();
  try {
    seedFundingAccountStatusFixture(context);
    context.state.accounts.push({
      ...context.state.accounts[0]!,
      id: 'card',
      name: 'Credit card',
      linkedAccountSubjectId: 'as-1-2100',
      type: 'CARD',
      balanceWon: 0
    });
    addPostedEntry(context, 'transfer', [
      ['1010', 'acc-1b', 40_000, 0],
      ['1010', 'acc-1', 0, 40_000]
    ]);
    addPostedEntry(context, 'purchase', [
      ['5100', null, 30_000, 0],
      ['2100', 'card', 0, 30_000]
    ]);
    addPostedEntry(context, 'payment', [
      ['2100', 'card', 20_000, 0],
      ['1010', 'acc-1', 0, 20_000]
    ]);
    const summary = await readPostedSummary(context, 'period-funding-open-1');
    const card = summary.accounts.find((account) => account.id === 'card');
    assert.equal(card?.expenseWon, 30_000);
    assert.equal(card?.transferInWon, 20_000);
    assert.equal(card?.basisClosingBalanceWon, 10_000);
    assert.equal(summary.totals.transactionCount, 3);
    assert.equal(summary.totals.transferInWon, 60_000);
    assert.equal(summary.totals.transferOutWon, 60_000);
    assert.equal(summary.totals.netFlowWon, -30_000);
    assert.equal(summary.totals.expenseWon, 30_000);
    assert.equal(summary.totals.incomeWon, 0);
  } finally {
    await context.close();
  }
});

function seedFundingAccountStatusFixture(context: RequestContext) {
  context.state.accountingPeriods.push({
    id: 'period-funding-open-1',
    tenantId: 'tenant-1',
    ledgerId: 'ledger-1',
    year: 2026,
    month: 3,
    startDate: new Date('2026-03-01T00:00:00.000Z'),
    endDate: new Date('2026-04-01T00:00:00.000Z'),
    status: AccountingPeriodStatus.OPEN,
    openedAt: new Date('2026-03-01T00:00:00.000Z'),
    lockedAt: null,
    createdAt: new Date('2026-03-01T00:00:00.000Z'),
    updatedAt: new Date('2026-03-01T00:00:00.000Z')
  });
  context.state.periodStatusHistory.push({
    id: 'period-history-funding-open-1',
    tenantId: 'tenant-1',
    ledgerId: 'ledger-1',
    periodId: 'period-funding-open-1',
    fromStatus: null,
    toStatus: AccountingPeriodStatus.OPEN,
    eventType: 'OPEN',
    reason: '3월 운영 시작',
    actorType: AuditActorType.TENANT_MEMBERSHIP,
    actorMembershipId: 'membership-1',
    changedAt: new Date('2026-03-01T00:00:00.000Z')
  });
  context.state.openingBalanceSnapshots.push({
    id: 'opening-funding-open-1',
    tenantId: 'tenant-1',
    ledgerId: 'ledger-1',
    effectivePeriodId: 'period-funding-open-1',
    sourceKind: 'CARRY_FORWARD',
    createdAt: new Date('2026-03-01T00:00:00.000Z'),
    createdByActorType: AuditActorType.TENANT_MEMBERSHIP,
    createdByMembershipId: 'membership-1'
  });
  context.state.balanceSnapshotLines.push({
    id: 'balance-funding-opening-1',
    snapshotKind: 'OPENING',
    openingSnapshotId: 'opening-funding-open-1',
    closingSnapshotId: null,
    accountSubjectId: 'as-1-1010',
    fundingAccountId: 'acc-1',
    balanceAmount: 2_000_000
  });

  for (const transaction of context.state.collectedTransactions) {
    if (transaction.tenantId !== 'tenant-1') {
      continue;
    }

    transaction.periodId = 'period-funding-open-1';
    if (transaction.id === 'ctx-seed-2') {
      transaction.status = CollectedTransactionStatus.READY_TO_POST;
    }
  }

  context.state.planItems.push({
    id: 'plan-funding-open-1',
    tenantId: 'tenant-1',
    ledgerId: 'ledger-1',
    periodId: 'period-funding-open-1',
    recurringRuleId: 'rr-seed-1',
    ledgerTransactionTypeId: 'ltt-1-expense',
    fundingAccountId: 'acc-1',
    categoryId: 'cat-1c',
    title: 'Phone bill',
    plannedAmount: 75_000,
    plannedDate: new Date('2026-03-28T00:00:00.000Z'),
    status: PlanItemStatus.DRAFT,
    createdAt: new Date('2026-03-01T00:00:00.000Z'),
    updatedAt: new Date('2026-03-01T00:00:00.000Z')
  });
}
