import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import type { PrismaConfirmCollectedTransactionStoreAdapter } from '../../../../src/modules/collected-transactions/infrastructure/prisma/prisma-confirm-collected-transaction-store.adapter';
import type { ConfirmTransactionContext } from '../../../../src/modules/collected-transactions/application/ports/confirm-collected-transaction-store.port';
import {
  cleanupIntegrationWorkspaceFixture,
  createIntegrationWorkspaceFixture,
  createRealApiPrismaIntegrationContext
} from '../../../support/prisma/context';

test('Confirmation respects explicit selection, PATCH semantics and concurrent changes', async (t) => {
  const context = await createRealApiPrismaIntegrationContext(t);
  if (!context) return;
  t.after(() => context.close());
  const fixture = await createIntegrationWorkspaceFixture(context.prisma, {
    prefix: 'prisma-confirm-integrity',
    fundingAccountName: 'Confirmation Account',
    expenseCategoryName: 'Confirmation Expense'
  });
  try {
    const { accessToken } = await context.login(
      fixture.email,
      fixture.password
    );
    const authHeaders = {
      authorization: `Bearer ${accessToken}`
    };

    const openResponse = await context.request('/accounting-periods', {
      method: 'POST',
      headers: authHeaders,
      body: {
        month: '2026-05',
        initializeOpeningBalance: true,
        openingBalanceLines: [
          {
            accountSubjectId: fixture.assetAccountSubjectId,
            fundingAccountId: fixture.fundingAccountId,
            balanceAmount: 2_000_000
          },
          {
            accountSubjectId: fixture.equityAccountSubjectId,
            balanceAmount: 2_000_000
          }
        ],
        note: 'Prisma adjustment opening'
      }
    });
    const openedPeriod = openResponse.body as {
      id: string;
      status: string;
      monthLabel: string;
    };

    assert.equal(openResponse.status, 201);
    assert.equal(openedPeriod.status, 'OPEN');
    assert.equal(openedPeriod.monthLabel, '2026-05');

    const endpoint = '/collected-transactions';
    const fields = {
      title: 'Confirmation test expense',
      type: 'EXPENSE',
      amountWon: 84_000,
      businessDate: '2026-05-10',
      fundingAccountId: fixture.fundingAccountId
    };
    async function createExpense(title: string) {
      const response = await context!.request(endpoint, {
        method: 'POST',
        headers: authHeaders,
        body: {
          ...fields,
          title,
          categoryId: fixture.expenseCategoryId,
          memo: 'original'
        }
      });
      assert.equal(response.status, 201);
      const item = response.body as { id: string; postingStatus: string };
      assert.equal(item.postingStatus, 'READY_TO_POST');
      return item.id;
    }
    const first = await createExpense(fields.title);
    const second = await createExpense('Second expense');
    const bulk = (body: unknown) =>
      context.request(endpoint + '/confirm-bulk', {
        method: 'POST',
        headers: authHeaders,
        body
      });
    const entries = () =>
      context.prisma.journalEntry.count({
        where: {
          ledgerId: fixture.ledgerId,
          sourceCollectedTransactionId: { in: [first, second] }
        }
      });
    const readExpense = (id: string) =>
      context.prisma.collectedTransaction.findUniqueOrThrow({
        where: { id },
        include: { postedJournalEntry: { include: { lines: true } } }
      });
    for (const transactionIds of [[], ['   '], [first, ' '], null]) {
      const invalid = await bulk({ transactionIds });
      assert.equal(invalid.status, 400);
    }
    assert.equal(await entries(), 0);
    const patch = (id: string, changes: Record<string, unknown>) =>
      context.request(endpoint + '/' + id, {
        method: 'PATCH',
        headers: authHeaders,
        body: { ...fields, ...changes }
      });

    assert.equal((await patch(second, {})).status, 200);
    const preserved = await readExpense(second);
    assert.equal(preserved.categoryId, fixture.expenseCategoryId);
    assert.equal(preserved.memo, 'original');
    assert.equal(preserved.status, 'READY_TO_POST');
    assert.equal(
      (await patch(second, { categoryId: null, memo: null })).status,
      200
    );
    const cleared = await readExpense(second);
    assert.equal(cleared.categoryId, null);
    assert.equal(cleared.memo, null);
    assert.equal(cleared.status, 'REVIEWED');
    assert.equal(
      (await patch(second, { categoryId: fixture.expenseCategoryId })).status,
      200
    );

    // Force the second HTTP request to commit between the transactional read and claim.
    // The transaction, both API requests and all reads and writes still use MySQL.
    const { PrismaConfirmCollectedTransactionStoreAdapter: Store } =
      await import('../../../../src/modules/collected-transactions/infrastructure/prisma/prisma-confirm-collected-transaction-store.adapter');
    const proto = Store.prototype;
    const run = proto.runInTransaction;
    let patchStatus: number | undefined;
    const spy = t.mock.method(proto, 'runInTransaction', function <
      T
    >(this: PrismaConfirmCollectedTransactionStoreAdapter, fn: (tx: ConfirmTransactionContext) => Promise<T>) {
      const execute = run.bind(this);
      return execute(async (tx) => {
        const read = tx.findLatestForConfirmation.bind(tx);
        tx.findLatestForConfirmation = async (scope, id) => {
          const current = await read(scope, id);
          if (id === first) {
            patchStatus = (await patch(first, { amountWon: 92_000 })).status;
          }
          return current;
        };
        return fn(tx);
      });
    });
    const confirm = () =>
      context.request(endpoint + '/' + first + '/confirm', {
        method: 'POST',
        headers: authHeaders
      });
    const conflict = await confirm();
    spy.mock.restore();
    assert.equal(patchStatus, 200);
    assert.equal(conflict.status, 409);
    assert.equal(await entries(), 0);
    const pending = await readExpense(first);
    assert.equal(Number(pending.amount), 92_000);
    assert.equal(pending.status, 'READY_TO_POST');
    assert.equal((await confirm()).status, 201);
    const posted = await readExpense(first);
    assert.equal(posted.status, 'POSTED');
    assert.equal(Number(posted.amount), 92_000);
    assert.ok(posted.postedJournalEntry);
    const lines = posted.postedJournalEntry.lines;
    assert.equal(lines.length, 2);
    assert.equal(
      lines.reduce((sum, line) => sum + Number(line.debitAmount), 0),
      92_000
    );
    assert.equal(
      lines.reduce((sum, line) => sum + Number(line.creditAmount), 0),
      92_000
    );

    const skipped = await bulk({
      transactionIds: [first, first, 'unavailable-workspace-id']
    });
    assert.equal(skipped.status, 200);
    assert.equal((skipped.body as { skippedCount: number }).skippedCount, 2);
    assert.equal(await entries(), 1);
    const all = await bulk({});
    assert.equal(all.status, 200);
    assert.equal((all.body as { succeededCount: number }).succeededCount, 1);
    assert.equal(await entries(), 2);

    // A balanced entry can still have the wrong amount. Exercise the read-only
    // CLI against only this disposable ledger and verify the CI exit status.
    await context.prisma.collectedTransaction.update({
      where: { id: first },
      data: { amount: 84_000 }
    });
    const audit = spawnSync(
      process.execPath,
      [
        require.resolve('../../../../prisma/accounting-integrity'),
        '--ledger-id',
        fixture.ledgerId,
        '--fail-on-findings'
      ],
      { encoding: 'utf8' }
    );
    assert.equal(audit.status, 2, audit.stderr);
    const report = JSON.parse(audit.stdout);
    assert.equal(report.ledgers.length, 1);
    assert.equal(report.ledgers[0].ledgerId, fixture.ledgerId);
    assert.ok(
      report.ledgers[0].findings.some(
        (finding: { code: string }) => finding.code === 'SOURCE_AMOUNT_MISMATCH'
      )
    );
  } finally {
    await cleanupIntegrationWorkspaceFixture(context.prisma, fixture);
  }
});
