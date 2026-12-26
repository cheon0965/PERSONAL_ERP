import type {
  LiabilityRepaymentScheduleItem,
  UpdateLiabilityRepaymentScheduleRequest
} from '@personal-erp/contracts';

export function canEditRepayment(item: LiabilityRepaymentScheduleItem) {
  if (item.postedJournalEntryId || item.status === 'POSTED') return false;
  if (item.linkedPlanItemId || item.status === 'MATCHED') {
    return (
      item.status === 'MATCHED' &&
      Boolean(item.linkedPlanItemId) &&
      item.canRescheduleAfterReversal
    );
  }
  return true;
}

export function prepareRepaymentInput(
  input: UpdateLiabilityRepaymentScheduleRequest,
  existing?: LiabilityRepaymentScheduleItem
): UpdateLiabilityRepaymentScheduleRequest {
  const { status, ...schedule } = input;
  if (!existing) return schedule;
  return {
    ...schedule,
    status: existing.canRescheduleAfterReversal ? 'SCHEDULED' : status
  };
}
