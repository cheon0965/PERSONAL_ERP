import type { QueryClient } from '@tanstack/react-query';

// 첫 키로 목록과 상세, 월별 조회를 함께 갱신합니다. 수집 거래는 확정 전에도
// 잔액에 반영되며 업로드, 차량 기록, 부채 상환 계획과 양방향으로 연결됩니다.
const operations = [
  'operations-summary',
  'operations-checklist',
  'operations-exceptions',
  'operations-month-end',
  'operations-import-status',
  'operations-alerts',
  'operations-exports'
];
const funding = ['dashboard-summary', 'funding-account-status', 'forecast'];
const vehicleLogs = [
  'vehicle-fuel-logs',
  'vehicle-maintenance-logs',
  'vehicle-operating-summary'
];
const transactions = [
  ...funding,
  ...vehicleLogs,
  ...operations,
  'collected-transactions',
  'plan-items',
  'liabilities',
  'import-batches',
  'import-row-collect-preview'
];
const journal = [...transactions, 'journal-entries', 'accounting-periods'];
const periods = [...journal, 'carry-forwards', 'financial-statements'];

const affectedQueries = {
  transactions,
  journal,
  periods,
  imports: [...operations, 'import-batches', 'import-row-collect-preview'],
  liabilities: ['liabilities', 'dashboard-summary', 'forecast'],
  recurring: [
    'recurring-rules',
    'insurance-policies',
    'dashboard-summary',
    'forecast'
  ],
  referenceData: [
    ...journal,
    'reference-data',
    'operations-system-status',
    'vehicles',
    'insurance-policies',
    'recurring-rules'
  ]
};

export function invalidateWorkspaceQueries(
  queryClient: QueryClient,
  change: keyof typeof affectedQueries
) {
  const roots = affectedQueries[change];
  return queryClient.invalidateQueries({
    predicate: ({ queryKey: [root, group] }) =>
      (typeof root === 'string' && roots.includes(root)) ||
      (roots.includes('funding-account-status') &&
        root === 'reference-data' &&
        group === 'funding-accounts')
  });
}
