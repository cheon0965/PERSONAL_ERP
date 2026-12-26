import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  DashboardSummary,
  ForecastResponse,
  CollectedTransactionDetailItem,
  CollectedTransactionItem,
  FundingAccountItem,
  FundingAccountOverviewBasis,
  FundingAccountOverviewResponse
} from '@personal-erp/contracts';
import { resetDemoUserAndOwnedWorkspaces } from '../../../../prisma/demo-reset';
import {
  cleanupIntegrationWorkspaceFixture,
  createIntegrationWorkspaceFixture,
  createRealApiPrismaIntegrationContext,
  type IntegrationWorkspaceFixture
} from '../../../support/prisma/context';

test('Real API/DB keeps initial balances, both transfer directions and expenses consistent through close', async (t) => {
  const context = await createRealApiPrismaIntegrationContext(t);
  if (!context) return;
  const { prisma, request } = context;
  let fixture: IntegrationWorkspaceFixture | undefined;
  try {
    fixture = await createIntegrationWorkspaceFixture(prisma, {
      prefix: 'funding-balances'
    });
    const { accessToken } = await context.login(
      fixture.email,
      fixture.password
    );
    const headers = { authorization: `Bearer ${accessToken}` };
    const open = await request('/accounting-periods', {
      headers,
      body: {
        month: '2026-03',
        initializeOpeningBalance: true,
        openingBalanceLines: [
          {
            accountSubjectId: fixture.assetAccountSubjectId,
            fundingAccountId: fixture.fundingAccountId,
            balanceAmount: 1_000_000
          },
          {
            accountSubjectId: fixture.equityAccountSubjectId,
            balanceAmount: 1_000_000
          }
        ]
      }
    });
    assert.equal(open.status, 201);
    const periodId = (open.body as { id: string }).id;

    async function openBank(name: string, initialBalanceWon: number) {
      const result = await request('/funding-accounts', {
        headers,
        body: { type: 'BANK', name, initialBalanceWon }
      });
      assert.equal(result.status, 201);
      return (result.body as FundingAccountItem).id;
    }
    const bankId = await openBank('Bank', 100_000);
    const savingsId = await openBank('Savings', 0);
    const originalId = fixture.fundingAccountId;
    async function assertBalances(bank: number, savings: number) {
      const result = await request('/funding-accounts', { headers });
      assert.equal(result.status, 200);
      const balances = new Map(
        (result.body as FundingAccountItem[]).map((account) => [
          account.id,
          account.balanceWon
        ])
      );
      // The original account stores 2,000,000, superseded by the opening snapshot.
      assert.equal(balances.get(originalId), 1_000_000);
      assert.equal(balances.get(bankId), bank);
      assert.equal(balances.get(savingsId), savings);
    }
    async function summary(
      basis: FundingAccountOverviewBasis,
      accountId?: string
    ) {
      const query = new URLSearchParams({ periodId, basis });
      if (accountId) query.set('fundingAccountId', accountId);
      const result = await request(`/funding-account-status/summary?${query}`, {
        headers
      });
      assert.equal(result.status, 200);
      return result.body as FundingAccountOverviewResponse;
    }

    async function assertFirstTransfer(
      basis: FundingAccountOverviewBasis,
      pending: boolean
    ) {
      const overview = await summary(basis);
      assert.equal(overview.totals.liveBalanceWon, 1_100_000);
      assert.equal(overview.totals.basisClosingBalanceWon, 1_100_000);
      assert.equal(overview.totals.transferOutWon, 10_000);
      assert.equal(overview.totals.transferInWon, 10_000);
      assert.equal(overview.totals.incomeWon, 0);
      assert.equal(overview.totals.expenseWon, 0);
      assert.equal(overview.totals.netFlowWon, 0);
      assert.equal(overview.totals.transactionCount, 1);
      assert.equal(overview.totals.pendingTransactionCount, pending ? 1 : 0);
      assert.equal(overview.totals.postedTransactionCount, pending ? 0 : 1);
      assert.equal(overview.trend[0]?.netFlowWon, 0);
      assert.equal(
        overview.accounts.find((account) => account.id === bankId)
          ?.transferOutWon,
        10_000
      );
      assert.equal(
        overview.accounts.find((account) => account.id === savingsId)
          ?.transferInWon,
        10_000
      );
      assert.deepEqual(
        overview.transactions.map((row) => row.flowKind),
        ['TRANSFER', 'TRANSFER']
      );
      assert.equal(new Set(overview.transactions.map((row) => row.id)).size, 2);

      const savings = await summary(basis, savingsId);
      assert.equal(savings.totals.transactionCount, 1);
      assert.equal(savings.totals.pendingTransactionCount, pending ? 1 : 0);
      assert.equal(savings.totals.netFlowWon, 10_000);
      assert.equal(savings.totals.basisClosingBalanceWon, 10_000);
      assert.equal(savings.trend[0]?.netFlowWon, 10_000);
      assert.deepEqual(
        savings.transactions.map((row) => row.fundingAccountId),
        [savingsId]
      );
    }

    async function confirm(id: string) {
      const result = await request(`/collected-transactions/${id}/confirm`, {
        method: 'POST',
        headers
      });
      assert.equal(result.status, 201);
    }
    const openingEntry = await prisma.journalEntry.findFirstOrThrow({
      where: { periodId, sourceKind: 'OPENING_BALANCE' }
    });
    const rejected = await request(
      '/journal-entries/' + openingEntry.id + '/reverse',
      {
        method: 'POST',
        headers,
        body: {
          entryDate: '2026-03-02',
          reason: 'Opening balance must be preserved.'
        }
      }
    );
    assert.equal(rejected.status, 409);
    await assertBalances(100_000, 0);
    const transferType = await prisma.ledgerTransactionType.findUniqueOrThrow({
      where: {
        ledgerId_code: { ledgerId: fixture.ledgerId, code: 'TRANSFER_BASIC' }
      }
    });
    for (const direction of ['OUTFLOW', 'INFLOW'] as const) {
      const first = direction === 'OUTFLOW';
      const fields = {
        type: 'TRANSFER',
        title: `Transfer ${direction}`,
        amountWon: 10_000,
        businessDate: first ? '2026-03-05' : '2026-03-07',
        fundingAccountId: bankId
      };
      const created = await request('/collected-transactions', {
        headers,
        body: {
          ...fields,
          counterpartyFundingAccountId: savingsId,
          ledgerTransactionTypeId: transferType.id,
          fundingAccountDirection: direction
        }
      });
      assert.equal(created.status, 201);
      const transfer = created.body as CollectedTransactionItem;
      assert.equal(transfer.postingStatus, 'READY_TO_POST');
      const path = `/collected-transactions/${transfer.id}`;
      if (first) {
        const cleared = await request(path, {
          method: 'PATCH',
          headers,
          body: {
            ...fields,
            counterpartyFundingAccountId: null,
            fundingAccountDirection: null
          }
        });
        assert.equal(cleared.status, 200);
        const incomplete = cleared.body as CollectedTransactionItem;
        assert.equal(incomplete.postingStatus, 'REVIEWED');
        assert.equal(incomplete.counterpartyFundingAccountId, null);
        assert.equal(incomplete.fundingAccountDirection, null);
        const restored = await request(path, {
          method: 'PATCH',
          headers,
          body: {
            ...fields,
            counterpartyFundingAccountId: savingsId,
            fundingAccountDirection: direction
          }
        });
        assert.equal(restored.status, 200);
      }
      const edited = await request(path, {
        method: 'PATCH',
        headers,
        body: { ...fields, memo: 'Keep both accounts' }
      });
      assert.equal(edited.status, 200);
      const reloaded = await request(path, { headers });
      assert.equal(reloaded.status, 200);
      const saved = reloaded.body as CollectedTransactionDetailItem;
      assert.equal(saved.memo, 'Keep both accounts');
      assert.equal(saved.fundingAccountDirection, direction);
      assert.equal(saved.counterpartyFundingAccountId, savingsId);
      assert.equal(saved.ledgerTransactionTypeId, transferType.id);
      assert.equal(saved.postingStatus, 'READY_TO_POST');

      await assertBalances(first ? 90_000 : 100_000, first ? 10_000 : 0);
      if (first) {
        await assertFirstTransfer('COLLECTED_TRANSACTIONS', true);
        const posted = await summary('POSTED_JOURNALS', savingsId);
        assert.equal(posted.totals.pendingTransactionCount, 1);
        assert.equal(posted.totals.basisClosingBalanceWon, 0);
        assert.equal(posted.totals.liveBalanceWon, 10_000);
      }
      await confirm(transfer.id);
      await assertBalances(first ? 90_000 : 100_000, first ? 10_000 : 0);
      if (first) {
        await assertFirstTransfer('COLLECTED_TRANSACTIONS', false);
        await assertFirstTransfer('POSTED_JOURNALS', false);
      }
    }

    const expense = await request('/collected-transactions', {
      headers,
      body: {
        type: 'EXPENSE',
        title: 'Account expense',
        amountWon: 20_000,
        businessDate: '2026-03-10',
        fundingAccountId: bankId,
        categoryId: fixture.expenseCategoryId
      }
    });
    assert.equal(expense.status, 201);
    await assertBalances(80_000, 0);
    await confirm((expense.body as CollectedTransactionItem).id);
    await assertBalances(80_000, 0);
    for (const basis of [
      'COLLECTED_TRANSACTIONS',
      'POSTED_JOURNALS'
    ] as const) {
      const { totals } = await summary(basis, bankId);
      assert.equal(totals.openingBalanceWon, 100_000);
      assert.equal(totals.basisClosingBalanceWon, 80_000);
      assert.equal(totals.liveBalanceWon, 80_000);
      assert.equal(totals.transferInWon, 10_000);
      assert.equal(totals.transferOutWon, 10_000);
      assert.equal(totals.expenseWon, 20_000);
    }
    const forecast = await request(`/forecast/monthly?periodId=${periodId}`, {
      headers
    });
    assert.equal(forecast.status, 200);
    assert.equal(
      (forecast.body as { actualBalanceWon: number }).actualBalanceWon,
      1_080_000
    );
    const card = await request('/funding-accounts', {
      headers,
      body: { name: 'Card', type: 'CARD', initialBalanceWon: 0 }
    });
    assert.equal(card.status, 201);
    const cardId = (card.body as FundingAccountItem).id;
    const charge = await request('/collected-transactions', {
      headers,
      body: {
        type: 'EXPENSE',
        title: 'Card purchase',
        amountWon: 30_000,
        businessDate: '2026-03-15',
        fundingAccountId: cardId,
        categoryId: fixture.expenseCategoryId
      }
    });
    assert.equal(charge.status, 201);
    async function checkCash(cash: number, payable: number, locked = false) {
      const balances = (await request('/funding-accounts', { headers }))
        .body as FundingAccountItem[];
      assert.equal(balances.find((a) => a.id === cardId)?.balanceWon, payable);
      const overview = await summary('COLLECTED_TRANSACTIONS');
      assert.equal(overview.totals.liveBalanceWon, cash - payable);
      assert.equal(overview.totals.basisClosingBalanceWon, cash - payable);
      assert.equal(
        (await summary('COLLECTED_TRANSACTIONS', cardId)).totals.liveBalanceWon,
        payable
      );
      if (locked)
        assert.equal(
          (await summary('POSTED_JOURNALS')).trend.at(-1)?.closingBalanceWon,
          cash - payable
        );
      for (const route of ['/forecast/monthly', '/dashboard/summary']) {
        const result = await request(route + '?periodId=' + periodId, {
          headers
        });
        assert.equal(result.status, 200);
        const body = result.body as DashboardSummary | ForecastResponse;
        assert.equal(body.actualBalanceWon, cash, route + ' cash');
        assert.equal(
          body.basisStatus,
          locked ? 'OFFICIAL_LOCKED' : 'LIVE_OPERATIONS'
        );
        if (locked) assert.equal(body.expectedMonthEndBalanceWon, cash);
      }
    }
    await checkCash(1_080_000, 30_000);
    await confirm((charge.body as CollectedTransactionItem).id);
    await checkCash(1_080_000, 30_000);
    const paymentType = await prisma.ledgerTransactionType.findUniqueOrThrow({
      where: {
        ledgerId_code: { ledgerId: fixture.ledgerId, code: 'CARD_PAYMENT' }
      }
    });
    const paymentFields = {
      type: 'TRANSFER',
      title: 'Pay card',
      amountWon: 10_000,
      businessDate: '2026-03-31',
      fundingAccountId: bankId,
      counterpartyFundingAccountId: cardId,
      fundingAccountDirection: 'OUTFLOW'
    };
    const invalid = await request('/collected-transactions', {
      headers,
      body: { ...paymentFields, ledgerTransactionTypeId: transferType.id }
    });
    assert.equal(invalid.status, 400);
    const payment = await request('/collected-transactions', {
      headers,
      body: { ...paymentFields, ledgerTransactionTypeId: paymentType.id }
    });
    assert.equal(payment.status, 201);
    await checkCash(1_070_000, 20_000);
    await confirm((payment.body as CollectedTransactionItem).id);
    await checkCash(1_070_000, 20_000);
    const close = await request(`/accounting-periods/${periodId}/close`, {
      headers,
      body: { note: 'Close funding test' }
    });
    assert.equal(close.status, 201);
    assert.equal(
      (close.body as { closingSnapshot: { totalAssetAmount: number } })
        .closingSnapshot.totalAssetAmount,
      1_070_000
    );
    await assertBalances(70_000, 0);
    await checkCash(1_070_000, 20_000, true);
  } finally {
    try {
      if (fixture) await cleanupIntegrationWorkspaceFixture(prisma, fixture);
    } finally {
      await context.close();
    }
  }
});

test('Real database demo reset is idempotent and preserves other tenants with linked accounts', async (t) => {
  const context = await createRealApiPrismaIntegrationContext(t);
  if (!context) return;
  const { prisma } = context;
  const fixtures: IntegrationWorkspaceFixture[] = [];
  async function linkedWorkspace() {
    const fixture = await createIntegrationWorkspaceFixture(prisma, {
      prefix: 'demo-reset'
    });
    fixtures.push(fixture);
    await prisma.account.update({
      where: { id: fixture.fundingAccountId },
      data: { linkedAccountSubjectId: fixture.assetAccountSubjectId }
    });
    return fixture;
  }
  try {
    const demo = await linkedWorkspace();
    const other = await linkedWorkspace();
    const first = await resetDemoUserAndOwnedWorkspaces(prisma, demo.email);
    assert.equal(first.userDeleted, true);
    assert.deepEqual(first.deletedTenantIds, [demo.tenantId]);
    const second = await resetDemoUserAndOwnedWorkspaces(prisma, demo.email);
    assert.equal(second.userDeleted, false);
    assert.deepEqual(second.deletedTenantIds, []);
    assert.equal(
      await prisma.account.count({ where: { tenantId: demo.tenantId } }),
      0
    );
    assert.equal(
      await prisma.accountSubject.count({ where: { tenantId: demo.tenantId } }),
      0
    );
    const saved = await prisma.account.findUniqueOrThrow({
      where: { id: other.fundingAccountId },
      select: { linkedAccountSubject: { select: { id: true, tenantId: true } } }
    });
    assert.deepEqual(saved.linkedAccountSubject, {
      id: other.assetAccountSubjectId,
      tenantId: other.tenantId
    });
  } finally {
    try {
      for (const fixture of fixtures)
        await cleanupIntegrationWorkspaceFixture(prisma, fixture);
    } finally {
      await context.close();
    }
  }
});
