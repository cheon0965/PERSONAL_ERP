import assert from 'node:assert/strict';
import test from 'node:test';
import type { LiabilityRepaymentScheduleItem } from '@personal-erp/contracts';
import {
  canEditRepayment,
  prepareRepaymentInput
} from '../src/features/liabilities/repayment-edit';

const matched: LiabilityRepaymentScheduleItem = {
  id: 'repayment',
  liabilityAgreementId: 'agreement',
  liabilityAgreementTitle: 'Loan',
  dueDate: '2026-05-15',
  principalAmount: 90_000,
  interestAmount: 9_000,
  feeAmount: 1_000,
  totalAmount: 100_000,
  status: 'MATCHED',
  linkedPlanItemId: 'plan',
  matchedCollectedTransactionId: 'transaction',
  matchedCollectedTransactionTitle: 'Repayment',
  postedJournalEntryId: null,
  postedJournalEntryNumber: null,
  canRescheduleAfterReversal: false,
  memo: null
};

test('only a reversed matched repayment can be edited while linked', () => {
  assert.equal(canEditRepayment(matched), false);
  const reversed = { ...matched, canRescheduleAfterReversal: true };
  assert.equal(canEditRepayment(reversed), true);
  assert.equal(
    canEditRepayment({ ...reversed, postedJournalEntryId: 'journal' }),
    false
  );
  assert.equal(canEditRepayment({ ...reversed, status: 'POSTED' }), false);
  assert.equal(
    canEditRepayment({ ...reversed, linkedPlanItemId: null }),
    false
  );
});

test('the drawer resets reversed matches to scheduled and omits status on initial creation', () => {
  const schedule = { dueDate: '2026-06-15', principalAmount: 88_000 };
  const form = { ...schedule, status: 'MATCHED' as const };
  assert.deepEqual(
    prepareRepaymentInput(form, {
      ...matched,
      canRescheduleAfterReversal: true
    }),
    {
      ...schedule,
      status: 'SCHEDULED'
    }
  );
  assert.deepEqual(prepareRepaymentInput(form), schedule);
});
