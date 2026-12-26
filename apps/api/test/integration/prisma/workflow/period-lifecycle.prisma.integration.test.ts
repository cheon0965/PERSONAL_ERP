import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  CloseAccountingPeriodResponse,
  FinancialStatementsView
} from '@personal-erp/contracts';
import {
  cleanupIntegrationWorkspaceFixture,
  createIntegrationWorkspaceFixture,
  createRealApiPrismaIntegrationContext,
  type IntegrationWorkspaceFixture
} from '../../../support/prisma/context';

test('Real API/DB serializes first open and reopen and treats new bank balances as equity', async (t) => {
  const context = await createRealApiPrismaIntegrationContext(t);
  if (!context) return;
  const { prisma, request } = context;
  let fixture: IntegrationWorkspaceFixture | undefined;
  try {
    fixture = await createIntegrationWorkspaceFixture(prisma, {
      prefix: 'period-race'
    });
    const { accessToken } = await context.login(
      fixture.email,
      fixture.password
    );
    const headers = { authorization: 'Bearer ' + accessToken };
    const openingBalanceLines = [
      {
        accountSubjectId: fixture.assetAccountSubjectId,
        fundingAccountId: fixture.fundingAccountId,
        balanceAmount: 1_000_000
      },
      {
        accountSubjectId: fixture.equityAccountSubjectId,
        balanceAmount: 1_000_000
      }
    ];
    const opens = await Promise.all(
      ['2026-03', '2026-04'].map((month) =>
        request('/accounting-periods', {
          headers,
          body: { month, initializeOpeningBalance: true, openingBalanceLines }
        })
      )
    );
    assert.deepEqual(opens.map((r) => r.status).sort(), [201, 409]);
    const [period] = await prisma.accountingPeriod.findMany({
      where: { ledgerId: fixture.ledgerId }
    });
    assert.ok(period);
    assert.equal(
      await prisma.accountingPeriod.count({
        where: { ledgerId: fixture.ledgerId }
      }),
      1
    );
    const periodId = period.id;
    const bank = await request('/funding-accounts', {
      headers,
      body: { type: 'BANK', name: 'New bank', initialBalanceWon: 100_000 }
    });
    assert.equal(bank.status, 201);

    const path = '/accounting-periods/' + periodId;
    const closed = await request(path + '/close', { headers, body: {} });
    assert.equal(closed.status, 201);
    const { closingSnapshot } = closed.body as CloseAccountingPeriodResponse;
    const storedLines = await prisma.balanceSnapshotLine.findMany({
      where: { closingSnapshotId: closingSnapshot.id },
      select: { id: true }
    });
    assert.deepEqual(
      closingSnapshot.lines.map((line) => line.id).sort(),
      storedLines.map((line) => line.id).sort()
    );
    const statements = await request('/financial-statements/generate', {
      headers,
      body: { periodId }
    });
    assert.equal(statements.status, 201);
    const { snapshots } = statements.body as FinancialStatementsView;
    assert.deepEqual(
      snapshots
        .find((s) => s.statementKind === 'CASH_FLOW_SUMMARY')
        ?.payload.summary.map((item) => item.amountWon),
      [0, 0, 0]
    );
    assert.deepEqual(
      snapshots
        .find((s) => s.statementKind === 'NET_WORTH_MOVEMENT')
        ?.payload.summary.map((item) => item.amountWon),
      [1_000_000, 0, 100_000, 1_100_000]
    );
    const generate = () =>
      request('/carry-forwards/generate', {
        headers,
        body: { fromPeriodId: periodId }
      });
    const generated = await Promise.all([generate(), generate()]);
    assert.deepEqual(generated.map((r) => r.status).sort(), [201, 409]);
    const carried = await prisma.carryForwardRecord.findFirstOrThrow({
      where: { fromPeriodId: periodId }
    });
    const cancel = await request('/carry-forwards/' + carried.id + '/cancel', {
      headers,
      body: { reason: 'Reopen first month' }
    });
    assert.equal(cancel.status, 201);
    const reopen = () =>
      request(path + '/reopen', {
        headers,
        body: { reason: 'Review first close' }
      });
    const reopened = await Promise.all([reopen(), reopen()]);
    assert.deepEqual(reopened.map((r) => r.status).sort(), [201, 409]);
    assert.equal(
      (
        await prisma.accountingPeriod.findUniqueOrThrow({
          where: { id: periodId }
        })
      ).status,
      'OPEN'
    );
    assert.equal(
      await prisma.accountingPeriod.count({
        where: { id: carried.toPeriodId }
      }),
      0
    );
    assert.equal(
      await prisma.closingSnapshot.count({ where: { periodId } }),
      0
    );
    assert.equal(
      await prisma.financialStatementSnapshot.count({ where: { periodId } }),
      0
    );
    assert.equal(
      await prisma.balanceSnapshotLine.count({
        where: { closingSnapshotId: closingSnapshot.id }
      }),
      0
    );
  } finally {
    try {
      if (fixture) await cleanupIntegrationWorkspaceFixture(prisma, fixture);
    } finally {
      await context.close();
    }
  }
});
