import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError } from '../../../src/common/application/errors/app-error';
import type { AuthenticatedUser } from '@personal-erp/contracts';
import {
  AccountingPeriodStatus,
  CollectedTransactionStatus,
  PostingPolicyKey
} from '@prisma/client';
import { ConfirmCollectedTransactionUseCase } from '../../../src/modules/collected-transactions/public';
import type {
  ConfirmationCollectedTransaction,
  CreateConfirmationJournalEntryInput
} from '../../../src/modules/collected-transactions/public';

const testUser: AuthenticatedUser = {
  id: 'user-1',
  email: 'owner@example.com',
  name: 'Owner',
  currentWorkspace: {
    tenant: {
      id: 'tenant-1',
      slug: 'tenant',
      name: 'Tenant',
      status: 'ACTIVE'
    },
    membership: {
      id: 'membership-1',
      role: 'OWNER',
      status: 'ACTIVE'
    },
    ledger: {
      id: 'ledger-1',
      name: 'Primary ledger',
      baseCurrency: 'KRW',
      timezone: 'Asia/Seoul',
      status: 'ACTIVE'
    }
  }
};

test('ConfirmCollectedTransactionUseCase rejects liability confirmations when repayment posting state is not updated', async () => {
  const transaction = buildCollectedTransaction({
    matchedPlanItemId: 'plan-1',
    matchedLiabilityRepaymentSchedule: {
      id: 'repayment-1',
      principalAmount: 90000,
      interestAmount: 10000,
      feeAmount: 0,
      totalAmount: 100000,
      postedJournalEntryId: null,
      liabilityAccountSubject: {
        id: 'sub-loan',
        ledgerId: 'ledger-1',
        subjectKind: 'LIABILITY',
        isActive: true
      },
      interestExpenseCategory: null,
      feeExpenseCategory: null
    }
  });
  const useCase = new ConfirmCollectedTransactionUseCase(
    createConfirmStore({
      collectedTransaction: transaction,
      liabilityRepaymentUpdatedCount: 0
    }) as never
  );

  await assert.rejects(
    () => useCase.execute(testUser, transaction.id),
    (error: unknown) =>
      error instanceof AppError &&
      error.kind === 'conflict' &&
      error.message === '부채 상환 스케줄 상태 갱신에 실패했습니다.'
  );
});

test('An unmapped principal cannot fall back to card payable, while interest alone can post', async () => {
  function confirm(principalAmount: number) {
    const transaction = buildCollectedTransaction({
      matchedPlanItemId: 'plan-1',
      matchedLiabilityRepaymentSchedule: {
        id: 'repayment-1',
        principalAmount,
        interestAmount: 100000 - principalAmount,
        feeAmount: 0,
        totalAmount: 100000,
        postedJournalEntryId: null,
        liabilityAccountSubject: null,
        interestExpenseCategory: null,
        feeExpenseCategory: null
      }
    });
    return new ConfirmCollectedTransactionUseCase(
      createConfirmStore({
        collectedTransaction: transaction,
        liabilityRepaymentUpdatedCount: 1
      }) as never
    ).execute(testUser, transaction.id);
  }
  await assert.rejects(
    () => confirm(90000),
    (error: unknown) =>
      error instanceof AppError &&
      error.kind === 'validation' &&
      error.message === '원금 상환에 사용할 부채 계정을 지정해 주세요.'
  );
  const posted = await confirm(0);
  assert.equal(posted.lines.length, 2);
  assert.equal(posted.lines[0]?.debitAmount, 100000);
});

test('ConfirmCollectedTransactionUseCase allows ordinary matched plan confirmations without liability repayment updates', async () => {
  const transaction = buildCollectedTransaction({
    matchedPlanItemId: 'plan-1',
    matchedLiabilityRepaymentSchedule: null
  });
  const useCase = new ConfirmCollectedTransactionUseCase(
    createConfirmStore({
      collectedTransaction: transaction,
      liabilityRepaymentUpdatedCount: 0
    }) as never
  );

  const result = await useCase.execute(testUser, transaction.id);

  assert.equal(result.id, 'je-1');
  assert.equal(result.entryNumber, '202603-0001');
});

function buildCollectedTransaction(
  overrides: Partial<ConfirmationCollectedTransaction> = {}
): ConfirmationCollectedTransaction {
  return {
    id: 'ctx-1',
    updatedAt: new Date('2026-03-15T09:00:00.000Z'),
    ledgerId: 'ledger-1',
    occurredOn: new Date('2026-03-15T00:00:00.000Z'),
    title: 'Loan repayment',
    memo: null,
    amount: 100000,
    status: CollectedTransactionStatus.READY_TO_POST,
    matchedPlanItemId: null,
    matchedLiabilityRepaymentSchedule: null,
    period: {
      id: 'period-1',
      year: 2026,
      month: 3,
      status: AccountingPeriodStatus.OPEN
    },
    fundingAccount: {
      id: 'acc-1',
      name: 'Main checking',
      type: 'BANK',
      linkedAccountSubject: null
    },
    counterpartyFundingAccount: null,
    fundingAccountDirection: 'OUTFLOW',
    category: {
      id: 'cat-expense',
      kind: 'EXPENSE',
      defaultAccountSubject: null
    },
    ledgerTransactionType: {
      id: 'ltt-expense',
      name: '기본 지출',
      postingPolicyKey: PostingPolicyKey.EXPENSE_BASIC
    },
    importedRow: null,
    postedJournalEntry: null,
    ...overrides
  };
}

function createConfirmStore(input: {
  collectedTransaction: ConfirmationCollectedTransaction;
  liabilityRepaymentUpdatedCount: number;
}) {
  const subjectById = new Map([
    ['sub-asset', { code: '1010', name: 'Cash and deposits' }],
    ['sub-liability', { code: '2100', name: 'Card payable' }],
    ['sub-loan', { code: '2200', name: 'Borrowings' }],
    ['sub-income', { code: '4100', name: 'Income' }],
    ['sub-expense', { code: '5100', name: 'Expense' }]
  ]);

  const ctx = {
    findLatestForConfirmation: async () => input.collectedTransaction,
    allocateJournalEntryNumber: async () => ({
      period: {
        id: 'period-1',
        year: 2026,
        month: 3
      },
      sequence: 1
    }),
    claimForConfirmation: async () => ({ count: 1 }),
    assertClaimSucceeded: async () => undefined,
    findActiveAccountSubjects: async () => [
      { id: 'sub-asset', code: '1010' },
      { id: 'sub-liability', code: '2100' },
      { id: 'sub-loan', code: '2200' },
      { id: 'sub-income', code: '4100' },
      { id: 'sub-expense', code: '5100' }
    ],
    createJournalEntry: async (entry: CreateConfirmationJournalEntryInput) => ({
      id: 'je-1',
      entryNumber: entry.entryNumber,
      entryDate: entry.entryDate,
      status: entry.status,
      sourceKind: entry.sourceKind,
      memo: entry.memo,
      reversesJournalEntryId: entry.reversesJournalEntryId ?? null,
      correctsJournalEntryId: entry.correctsJournalEntryId ?? null,
      correctionReason: entry.correctionReason ?? null,
      createdByActorType: entry.createdByActorType,
      createdByMembershipId: entry.createdByMembershipId,
      sourceCollectedTransaction: {
        id: input.collectedTransaction.id,
        title: input.collectedTransaction.title
      },
      lines: entry.lines.map((line, index) => ({
        id: `jel-${index + 1}`,
        lineNumber: line.lineNumber,
        debitAmount: line.debitAmount,
        creditAmount: line.creditAmount,
        description: line.description ?? null,
        accountSubject: subjectById.get(line.accountSubjectId) ?? {
          code: '0000',
          name: 'Unknown'
        },
        fundingAccount: line.fundingAccountId
          ? {
              name: input.collectedTransaction.fundingAccount.name
            }
          : null
      }))
    }),
    markMatchedPlanItemConfirmed: async () => undefined,
    markMatchedLiabilityRepaymentPosted: async () =>
      input.liabilityRepaymentUpdatedCount
  };

  return {
    findForConfirmation: async () => input.collectedTransaction,
    runInTransaction: async <T>(
      fn: (context: typeof ctx) => Promise<T>
    ): Promise<T> => fn(ctx)
  };
}
