import type { JournalEntryStatus } from '@personal-erp/contracts';

// 역분개는 원전표와 반대 분개를 각각의 귀속 월에 반영한다.
// 정정으로 대체된 SUPERSEDED 원전표만 집계에서 제외한다.
export const EFFECTIVE_JOURNAL_ENTRY_STATUSES: readonly JournalEntryStatus[] = [
  'POSTED',
  'REVERSED'
];

export function isEffectiveJournalEntryStatus(
  status: JournalEntryStatus
): boolean {
  return EFFECTIVE_JOURNAL_ENTRY_STATUSES.includes(status);
}
