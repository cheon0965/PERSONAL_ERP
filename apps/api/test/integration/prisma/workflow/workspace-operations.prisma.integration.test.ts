import assert from 'node:assert/strict';
import test from 'node:test';
import { PrismaCollectedTransactionStoreAdapter } from '../../../../src/modules/collected-transactions/infrastructure/prisma/prisma-collected-transaction-store.adapter';
import {
  cleanupIntegrationWorkspaceFixture,
  createIntegrationWorkspaceFixture,
  createRealApiPrismaIntegrationContext,
  type IntegrationWorkspaceFixture
} from '../../../support/prisma/context';

test('Owner workflows isolate two workspaces and reconcile repayment, operations, cash and closing reports', async (t) => {
  const context = await createRealApiPrismaIntegrationContext(t);
  if (!context) return;
  const { prisma, request } = context;
  const fixtures: IntegrationWorkspaceFixture[] = [];
  try {
    const first = await createIntegrationWorkspaceFixture(prisma, {
      prefix: 'operations-a'
    });
    fixtures.push(first);
    const second = await createIntegrationWorkspaceFixture(prisma, {
      prefix: 'operations-b',
      fundingAccountName: 'Other business bank'
    });
    fixtures.push(second);
    const { tenantId, ledgerId, userId, fundingAccountId } = first;
    const scope = { tenantId, ledgerId };
    const login = async (fixture: IntegrationWorkspaceFixture) => ({
      authorization:
        'Bearer ' +
        (await context.login(fixture.email, fixture.password)).accessToken
    });
    const headers = await login(first);
    const other = await login(second);
    const get = async (path: string, status = 200, auth = headers) => {
      const response = await request(path, { headers: auth });
      assert.equal(
        response.status,
        status,
        path +
          ' returned ' +
          response.status +
          ' ' +
          JSON.stringify(response.body).slice(0, 200)
      );
      return response.body;
    };
    const post = async (
      path: string,
      body: Record<string, unknown>,
      status = 201,
      auth = headers
    ) => {
      const response = await request(path, { headers: auth, body });
      assert.equal(
        response.status,
        status,
        path +
          ' returned ' +
          response.status +
          ' ' +
          JSON.stringify(response.body).slice(0, 200)
      );
      return response.body;
    };
    const subject = async (code: string) =>
      prisma.accountSubject.findUniqueOrThrow({
        where: { ledgerId_code: { ledgerId, code } }
      });
    const expense = await subject('5100');
    const card = await subject('2100');
    // 기존 장부에 표준 차입금 계정이 아직 없는 상태를 재현한다.
    const originalDebt = await subject('2200');
    await prisma.accountSubject.delete({ where: { id: originalDebt.id } });
    const fee = await prisma.accountSubject.create({
      data: {
        ...scope,
        code: '5991',
        name: 'Fee',
        statementType: expense.statementType,
        normalSide: expense.normalSide,
        subjectKind: 'EXPENSE'
      }
    });
    await prisma.category.update({
      where: { id: first.expenseCategoryId },
      data: { defaultAccountSubjectId: expense.id }
    });
    const category = await prisma.category.create({
      data: {
        ...scope,
        userId,
        kind: 'EXPENSE',
        name: 'Fee',
        normalizedName: 'fee',
        defaultAccountSubjectId: fee.id
      }
    });
    const agreementInput = {
      lenderName: 'Test lender',
      productName: 'Loan',
      principalAmount: 500_000,
      borrowedAt: '2026-04-20',
      interestRateType: 'FIXED',
      repaymentMethod: 'MANUAL',
      defaultFundingAccountId: fundingAccountId,
      interestExpenseCategoryId: first.expenseCategoryId,
      feeExpenseCategoryId: category.id
    };
    // 다른 장부에서 같은 코드가 이미 쓰이고 있으면 계정을 변경하거나 계약을 생성하지 않는다.
    const legacy = await prisma.accountSubject.update({
      where: { ledgerId_code: { ledgerId: second.ledgerId, code: '2200' } },
      data: { name: 'Custom liability', isSystem: false }
    });
    await post(
      '/liabilities',
      {
        ...agreementInput,
        defaultFundingAccountId: second.fundingAccountId,
        interestExpenseCategoryId: second.expenseCategoryId,
        feeExpenseCategoryId: null
      },
      409,
      other
    );
    assert.deepEqual(
      await prisma.accountSubject.findUnique({ where: { id: legacy.id } }),
      legacy
    );
    assert.equal(
      await prisma.liabilityAgreement.count({
        where: { ledgerId: second.ledgerId }
      }),
      0
    );
    const agreement = (await post('/liabilities', agreementInput)) as {
      id: string;
      liabilityAccountSubjectId: string;
    };
    const debt = await subject('2200');
    assert.equal(agreement.liabilityAccountSubjectId, debt.id);
    assert.equal(debt.name, '차입금');
    assert.equal((await subject('2100')).id, card.id);
    assert.equal(await prisma.journalEntry.count({ where: scope }), 0);
    const period = (await post('/accounting-periods', {
      month: '2026-05',
      initializeOpeningBalance: true,
      openingBalanceLines: [
        {
          accountSubjectId: first.assetAccountSubjectId,
          fundingAccountId,
          balanceAmount: 2_000_000
        },
        { accountSubjectId: debt.id, balanceAmount: 500_000 },
        {
          accountSubjectId: first.equityAccountSubjectId,
          balanceAmount: 1_500_000
        }
      ]
    })) as { id: string };
    const periodId = period.id;
    const schedules = '/liabilities/' + agreement.id + '/repayments';
    await get(schedules, 404, other);
    const repayment = (await post(schedules, {
      principalAmount: 90_000,
      interestAmount: 9_000,
      feeAmount: 1_000,
      dueDate: '2026-05-15'
    })) as { id: string };
    const action = schedules + '/' + repayment.id + '/generate-plan-item';
    const generated = await Promise.all([
      request(action, { headers, body: {} }),
      request(action, { headers, body: {} })
    ]);
    assert.deepEqual(generated.map((r) => r.status).sort(), [201, 409]);
    const { createdCollectedTransactionId } = generated.find(
      (r) => r.status === 201
    )!.body as { createdCollectedTransactionId: string };
    assert.equal(await prisma.planItem.count({ where: scope }), 1);
    assert.equal(await prisma.collectedTransaction.count({ where: scope }), 1);
    const transaction =
      '/collected-transactions/' + createdCollectedTransactionId;
    await get(transaction);
    await get(transaction, 404, other);
    await post('/accounting-periods/' + periodId + '/close', {}, 400);
    await post('/operations/notes', {
      periodId,
      kind: 'MONTH_END',
      title: '지급 검토',
      body: '원금과 비용을 구분해 대조합니다.'
    });
    await post(
      '/operations/exports',
      { periodId, scope: 'COLLECTED_TRANSACTIONS' },
      404,
      other
    );
    assert.equal(
      ((await get('/operations/notes', 200, other)) as { totalCount: number })
        .totalCount,
      0
    );
    const live = (await get('/dashboard/summary')) as {
      actualBalanceWon: number;
      remainingPlannedExpenseWon: number;
    };
    assert.equal(live.actualBalanceWon, 1_900_000);
    assert.equal(live.remainingPlannedExpenseWon, 0);
    for (const path of [
      'health',
      'health/ready',
      'auth/me',
      'auth/workspaces',
      'auth/account-security',
      'settings/workspace',
      'admin/members',
      'admin/audit-events',
      'admin/policy',
      'admin/navigation',
      'navigation/tree',
      'account-subjects',
      'categories',
      'funding-accounts',
      'ledger-transaction-types',
      'reference-data/readiness',
      'operations/summary',
      'operations/checklist',
      'operations/exceptions',
      'operations/month-end',
      'operations/import-status',
      'operations/system-status',
      'operations/alerts',
      'operations/exports',
      'operations/notes',
      'accounting-periods',
      'accounting-periods/current',
      'import-batches',
      'insurance-policies',
      'liabilities',
      'liabilities/overview',
      'plan-items',
      'recurring-rules',
      'collected-transactions',
      'journal-entries',
      'carry-forwards',
      'forecast/monthly',
      'funding-account-status/summary',
      'vehicles',
      'vehicles/operating-summary',
      'vehicles/fuel-logs',
      'vehicles/maintenance-logs'
    ]) {
      const body = await get('/' + path);
      const json = JSON.stringify(body);
      for (const value of [
        second.tenantId,
        second.ledgerId,
        second.fundingAccountId,
        second.email,
        second.fundingAccountName
      ]) {
        assert.equal(
          json.includes(value),
          false,
          path + ' belongs to a single workspace'
        );
      }
    }
    for (const path of [
      'admin/users',
      'admin/tenants',
      'admin/support-context',
      'admin/operations/status',
      'admin/security-threats'
    ]) {
      await get('/' + path, 403);
    }
    const confirmation = (await post(transaction + '/confirm', {})) as {
      hasPostedRepayment?: boolean;
    };
    assert.equal(confirmation.hasPostedRepayment, true);
    const entries = (await get('/journal-entries')) as {
      sourceCollectedTransactionId: string | null;
      hasPostedRepayment?: boolean;
    }[];
    assert.equal(
      entries.find(
        (entry) =>
          entry.sourceCollectedTransactionId === createdCollectedTransactionId
      )?.hasPostedRepayment,
      true
    );
    const posted = await prisma.journalEntry.findFirstOrThrow({
      where: {
        ...scope,
        sourceCollectedTransactionId: createdCollectedTransactionId
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } }
    });
    assert.deepEqual(
      posted.lines.map((line) => [
        line.accountSubjectId,
        Number(line.debitAmount),
        Number(line.creditAmount)
      ]),
      [
        [debt.id, 90000, 0],
        [expense.id, 9000, 0],
        [fee.id, 1000, 0],
        [first.assetAccountSubjectId, 0, 100000]
      ]
    );
    const summary = (await get('/liabilities/overview')) as {
      remainingPrincipalWon: number;
      currentPeriodDueWon: number;
    };
    assert.equal(summary.remainingPrincipalWon, 410000);
    assert.equal(summary.currentPeriodDueWon, 0);
    async function assertPostedRepayment(active: boolean) {
      const query = new URLSearchParams({ periodId, basis: 'POSTED_JOURNALS' });
      const { totals } = (await get(
        '/funding-account-status/summary?' + query.toString()
      )) as {
        totals: {
          expenseWon: number;
          incomeWon: number;
          netFlowWon: number;
          basisClosingBalanceWon: number;
        };
      };
      assert.equal(totals.incomeWon, 0);
      assert.equal(totals.expenseWon, active ? 10_000 : 0);
      assert.equal(totals.netFlowWon, active ? -100_000 : 0);
      assert.equal(
        totals.basisClosingBalanceWon,
        active ? 1_900_000 : 2_000_000
      );
      for (const path of ['/forecast/monthly', '/dashboard/summary']) {
        const report = (await get(path + '?periodId=' + periodId)) as {
          confirmedExpenseWon: number;
        };
        assert.equal(report.confirmedExpenseWon, totals.expenseWon, path);
      }
    }
    await assertPostedRepayment(true);
    const adjustment = '/journal-entries/' + posted.id;
    const replacement = {
      entryDate: '2026-05-16',
      reason: 'Direct replacement would bypass the repayment schedule.',
      lines: [
        { accountSubjectId: debt.id, debitAmount: 100_000, creditAmount: 0 },
        {
          accountSubjectId: first.assetAccountSubjectId,
          fundingAccountId,
          debitAmount: 0,
          creditAmount: 100_000
        }
      ]
    };
    await post(adjustment + '/correct', replacement, 409);
    const reversal = (await post(adjustment + '/reverse', {
      entryDate: '2026-05-16',
      reason: 'Cancel this repayment before rescheduling it.'
    })) as { id: string };
    const reversalPath = '/journal-entries/' + reversal.id;
    await post(reversalPath + '/reverse', { entryDate: '2026-05-16' }, 409);
    await post(reversalPath + '/correct', replacement, 409);
    const restored = (await get('/liabilities/overview')) as typeof summary;
    assert.equal(restored.remainingPrincipalWon, 500_000);
    assert.equal(restored.currentPeriodDueWon, 100_000);
    await assertPostedRepayment(false);
    const afterReversal = (await get('/dashboard/summary')) as typeof live;
    assert.equal(afterReversal.actualBalanceWon, 2_000_000);
    assert.equal(afterReversal.remainingPlannedExpenseWon, 100_000);
    const reversedSchedule = (
      (await get(schedules)) as {
        canRescheduleAfterReversal?: boolean;
        linkedPlanItemId: string;
      }[]
    )[0]!;
    assert.equal(reversedSchedule.canRescheduleAfterReversal, true);
    const reschedule = (dueDate: string) =>
      request(schedules + '/' + repayment.id, {
        method: 'PATCH',
        headers,
        body: {
          dueDate,
          principalAmount: 90_000,
          interestAmount: 9_000,
          feeAmount: 1_000,
          status: 'SCHEDULED'
        }
      });
    const rescheduled = await reschedule('2026-05-15');
    assert.equal(rescheduled.status, 200, JSON.stringify(rescheduled.body));
    assert.equal(
      (rescheduled.body as { linkedPlanItemId: string | null })
        .linkedPlanItemId,
      null
    );
    const previousPlan = await prisma.planItem.findUniqueOrThrow({
      where: { id: reversedSchedule.linkedPlanItemId }
    });
    assert.equal(previousPlan.status, 'SKIPPED');
    const oldTransaction = await prisma.collectedTransaction.findUniqueOrThrow({
      where: { id: createdCollectedTransactionId }
    });
    assert.equal(oldTransaction.status, 'CORRECTED');
    assert.equal(oldTransaction.matchedPlanItemId, previousPlan.id);
    const retry = (await post(action, {})) as {
      createdCollectedTransactionId: string;
    };
    assert.notEqual(
      retry.createdCollectedTransactionId,
      createdCollectedTransactionId
    );
    const retryEntry = (await post(
      '/collected-transactions/' +
        retry.createdCollectedTransactionId +
        '/confirm',
      {}
    )) as { id: string };
    assert.equal(
      ((await get('/liabilities/overview')) as typeof summary)
        .remainingPrincipalWon,
      410_000
    );
    await assertPostedRepayment(true);
    const afterRetry = (await get('/dashboard/summary')) as typeof live;
    assert.equal(afterRetry.actualBalanceWon, 1_900_000);
    assert.equal(afterRetry.remainingPlannedExpenseWon, 0);
    await post('/accounting-periods/' + periodId + '/close', {});
    await assertPostedRepayment(true);
    const store = new PrismaCollectedTransactionStoreAdapter(prisma);
    await assert.rejects(
      () =>
        store.createInWorkspace({
          ...scope,
          periodId,
          title: 'Stale pre-close input',
          type: 'EXPENSE',
          amountWon: 1000,
          businessDate: new Date('2026-05-17'),
          fundingAccountId,
          categoryId: first.expenseCategoryId
        }),
      { kind: 'conflict' }
    );
    assert.equal(await prisma.collectedTransaction.count({ where: scope }), 2);
    await post('/financial-statements/generate', { periodId });
    await get('/financial-statements?periodId=' + periodId);
    for (const exportScope of [
      'REFERENCE_DATA',
      'JOURNAL_ENTRIES',
      'COLLECTED_TRANSACTIONS',
      'FINANCIAL_STATEMENTS'
    ]) {
      const result = (await post('/operations/exports', {
        periodId,
        scope: exportScope
      })) as { rowCount: number; payload: string };
      assert.ok(result.rowCount > 0, exportScope);
      assert.ok(result.payload.startsWith('\ufeff'));
      assert.ok(!result.payload.includes(second.fundingAccountName));
    }
    const dashboard = (await get(
      '/dashboard/summary?periodId=' + periodId
    )) as { actualBalanceWon: number };
    assert.equal(dashboard.actualBalanceWon, live.actualBalanceWon);
    const closing = await prisma.closingSnapshot.findUniqueOrThrow({
      where: { periodId }
    });
    assert.equal(Number(closing.periodPnLAmount), -10_000);
    assert.equal(Number(closing.totalLiabilityAmount), 410_000);
    const allocations = await Promise.all(
      ['2026-06-15', '2026-07-15'].map((dueDate) =>
        request(schedules, {
          headers,
          body: { principalAmount: 210_000, dueDate }
        })
      )
    );
    // 두 요청이 모두 반영되면 90,000 + 420,000원으로 50만 원 계약을 초과한다.
    assert.deepEqual(allocations.map((r) => r.status).sort(), [201, 400]);
    assert.equal(
      await prisma.liabilityRepaymentSchedule.count({
        where: { ...scope, liabilityAgreementId: agreement.id }
      }),
      2
    );
    await post(schedules, { principalAmount: 1, dueDate: '2026-05-15' }, 409);
    const history = (await get('/operations/exports')) as {
      items: { latestExportedAt: string | null }[];
    };
    assert.equal(history.items.length, 4);
    assert.ok(history.items.every((item) => item.latestExportedAt));
    const isolated = (await get(
      '/operations/exports',
      200,
      other
    )) as typeof history;
    assert.ok(isolated.items.every((item) => item.latestExportedAt === null));

    // 이월한 5월 상환을 6월에 취소·재등록해도 5월의 마감액과 6월의 기초는 유지한다.
    const carry = (await post('/carry-forwards/generate', {
      fromPeriodId: periodId
    })) as { targetPeriod: { id: string } };
    const june = carry.targetPeriod.id;
    await post('/journal-entries/' + retryEntry.id + '/reverse', {
      entryDate: '2026-06-02',
      reason: 'Reschedule a repayment after month-end.'
    });
    const juneBefore = (await get(
      '/dashboard/summary?periodId=' + june
    )) as typeof live;
    assert.equal(juneBefore.actualBalanceWon, 2_000_000);
    assert.equal(
      ((await get('/liabilities/overview')) as typeof summary)
        .remainingPrincipalWon,
      500_000
    );
    const later = await reschedule('2026-06-05');
    assert.equal(later.status, 200, JSON.stringify(later.body));
    const regenerated = (await post(action, {})) as typeof retry;
    await post(
      '/collected-transactions/' +
        regenerated.createdCollectedTransactionId +
        '/confirm',
      {}
    );
    assert.equal(
      ((await get('/liabilities/overview')) as typeof summary)
        .remainingPrincipalWon,
      410_000
    );
    await assertPostedRepayment(true);
    const juneClosing = (await post(
      '/accounting-periods/' + june + '/close',
      {}
    )) as {
      closingSnapshot: {
        totalAssetAmount: number;
        totalLiabilityAmount: number;
        periodPnLAmount: number;
      };
    };
    assert.equal(juneClosing.closingSnapshot.totalAssetAmount, 1_900_000);
    assert.equal(juneClosing.closingSnapshot.totalLiabilityAmount, 410_000);
    assert.equal(juneClosing.closingSnapshot.periodPnLAmount, 0);
    assert.deepEqual(
      await prisma.closingSnapshot.findUniqueOrThrow({ where: { periodId } }),
      closing
    );
  } finally {
    try {
      for (const fixture of fixtures) {
        await prisma.liabilityAgreement.deleteMany({
          where: { tenantId: fixture.tenantId }
        });
        await cleanupIntegrationWorkspaceFixture(prisma, fixture);
      }
    } finally {
      await context.close();
    }
  }
});
