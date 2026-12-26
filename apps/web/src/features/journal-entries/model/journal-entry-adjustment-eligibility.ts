import type {
  AccountingPeriodItem,
  JournalEntryItem
} from '@personal-erp/contracts';
import { isDateWithinAccountingPeriod } from '../../accounting-periods/model/accounting-period-selection';

export function readJournalAdjustmentEligibility(
  entry: Pick<
    JournalEntryItem,
    | 'status'
    | 'entryDate'
    | 'sourceKind'
    | 'hasPostedRepayment'
    | 'reversesJournalEntryId'
  > | null,
  period: AccountingPeriodItem | null
) {
  const canReverse =
    entry?.status === 'POSTED' &&
    !entry.reversesJournalEntryId &&
    entry.sourceKind !== 'OPENING_BALANCE' &&
    entry.sourceKind !== 'CARRY_FORWARD' &&
    (period?.status === 'OPEN' || period?.status === 'IN_REVIEW');

  return {
    canReverse,
    canCorrect:
      canReverse &&
      !entry.hasPostedRepayment &&
      isDateWithinAccountingPeriod(entry.entryDate.slice(0, 10), period)
  };
}
