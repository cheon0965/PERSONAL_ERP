import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  DashboardSummary,
  ForecastResponse
} from '@personal-erp/contracts';
import {
  cleanupIntegrationWorkspaceFixture,
  createIntegrationWorkspaceFixture,
  createRealApiPrismaIntegrationContext,
  type IntegrationWorkspaceFixture
} from '../../../support/prisma/context';

test('Forecast respects the selected month, pending matches and each individual scheduled payment', async (t) => {
  const context = await createRealApiPrismaIntegrationContext(t);
  if (!context) return;
  const { prisma, request } = context;
  let fixture: IntegrationWorkspaceFixture | undefined;
  try {
    fixture = await createIntegrationWorkspaceFixture(prisma, {
      prefix: 'forecast'
    });
    const { accessToken } = await context.login(
      fixture.email,
      fixture.password
    );
    const headers = { authorization: 'Bearer ' + accessToken };
    const { tenantId, ledgerId, userId, fundingAccountId } = fixture;
    const scope = { tenantId, ledgerId };
    const periods = new Map<number, string>();
    for (const month of [6, 7, 8, 9, 10, 11, 12]) {
      const period = await prisma.accountingPeriod.create({
        data: {
          ...scope,
          year: 2026,
          month,
          startDate: new Date(Date.UTC(2026, month - 1, 1)),
          endDate: new Date(Date.UTC(2026, month, 1))
        }
      });
      periods.set(month, period.id);
    }
    const id = periods.get(7)!;
    const expenseType = await prisma.ledgerTransactionType.findUniqueOrThrow({
      where: { ledgerId_code: { ledgerId, code: 'EXPENSE_BASIC' } }
    });
    const fields = {
      ...scope,
      ledgerTransactionTypeId: expenseType.id,
      fundingAccountId
    };
    const plan = await prisma.planItem.create({
      data: {
        ...fields,
        periodId: id,
        title: 'Pending',
        plannedAmount: 11000,
        plannedDate: new Date('2026-07-31'),
        status: 'MATCHED'
      }
    });
    await prisma.collectedTransaction.create({
      data: {
        ...fields,
        periodId: id,
        title: 'Pending',
        matchedPlanItemId: plan.id,
        amount: 11000,
        occurredOn: new Date('2026-07-31')
      }
    });
    await prisma.collectedTransaction.create({
      data: {
        ...fields,
        periodId: periods.get(8)!,
        title: 'Future',
        amount: 20000,
        occurredOn: new Date('2026-08-01')
      }
    });
    const ruleFields = {
      ...scope,
      userId,
      ledgerTransactionTypeId: expenseType.id,
      accountId: fundingAccountId
    };
    const weekly = await prisma.recurringRule.create({
      data: {
        ...ruleFields,
        title: 'Weekly',
        amountWon: 1000,
        frequency: 'WEEKLY',
        startDate: new Date('2026-08-01')
      }
    });
    const nextPlan = await prisma.planItem.create({
      data: {
        ...fields,
        periodId: periods.get(8)!,
        title: 'Overridden',
        plannedAmount: 1500,
        plannedDate: new Date('2026-08-08'),
        recurringRuleId: weekly.id,
        status: 'MATCHED'
      }
    });
    await prisma.collectedTransaction.create({
      data: {
        ...fields,
        periodId: periods.get(8)!,
        title: 'Overridden',
        amount: 1500,
        occurredOn: new Date('2026-08-08'),
        matchedPlanItemId: nextPlan.id
      }
    });
    await prisma.planItem.create({
      data: {
        ...fields,
        periodId: periods.get(8)!,
        title: 'Skipped',
        plannedAmount: 1000,
        plannedDate: new Date('2026-08-15'),
        recurringRuleId: weekly.id,
        status: 'SKIPPED'
      }
    });
    const monthly = await prisma.recurringRule.create({
      data: {
        ...ruleFields,
        title: 'Premium',
        amountWon: 23000,
        frequency: 'MONTHLY',
        startDate: new Date('2026-08-31'),
        dayOfMonth: 31
      }
    });
    await prisma.insurancePolicy.create({
      data: {
        ...scope,
        userId,
        provider: 'Insurer',
        normalizedProvider: 'insurer',
        productName: 'Policy',
        normalizedProductName: 'policy',
        linkedRecurringRuleId: monthly.id,
        monthlyPremiumWon: 23000,
        paymentDay: 31,
        recurringStartDate: new Date('2026-08-31')
      }
    });
    await prisma.recurringRule.create({
      data: {
        ...ruleFields,
        title: 'Outside August',
        amountWon: 70000,
        frequency: 'QUARTERLY',
        startDate: new Date('2026-07-01')
      }
    });
    const response = await request('/forecast/monthly?periodId=' + id, {
      headers
    });
    assert.equal(response.status, 200);
    const forecast = response.body as ForecastResponse;
    const dashboard = (
      await request('/dashboard/summary?periodId=' + id, { headers })
    ).body as DashboardSummary;
    for (const summary of [forecast, dashboard]) {
      assert.equal(summary.actualBalanceWon, 1_989_000);
      assert.equal(summary.remainingPlannedExpenseWon, 0);
      assert.deepEqual(summary.trend.map((p) => p.monthLabel).sort(), [
        '2026-06',
        '2026-07'
      ]);
    }
    assert.equal(forecast.periodComparison?.previousMonthLabel, '2026-06');
    assert.equal(forecast.nextMonthProjection?.estimatedExpenseWon, 27_500);
    assert.equal(forecast.nextMonthProjection?.estimatedFixedCosts.length, 2);
    assert.deepEqual(forecast.categoryDrivers, []);
    await prisma.accountingPeriod.update({
      where: { id },
      data: { status: 'LOCKED' }
    });
    for (const route of ['/forecast/monthly', '/dashboard/summary']) {
      assert.equal(
        (await request(route + '?periodId=' + id, { headers })).status,
        409
      );
    }
  } finally {
    try {
      if (fixture) {
        await prisma.insurancePolicy.deleteMany({
          where: { tenantId: fixture.tenantId }
        });
        await cleanupIntegrationWorkspaceFixture(prisma, fixture);
      }
    } finally {
      await context.close();
    }
  }
});
