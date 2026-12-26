type CategoryKind = 'INCOME' | 'EXPENSE' | 'TRANSFER';
type LedgerTransactionFlowKind =
  | 'INCOME'
  | 'EXPENSE'
  | 'TRANSFER'
  | 'ADJUSTMENT'
  | 'OPENING_BALANCE'
  | 'CARRY_FORWARD';

const DAY_MS = 24 * 60 * 60 * 1000;

export function resolveLedgerTransactionTypeId(
  explicitType: {
    id: string;
    flowKind: LedgerTransactionFlowKind;
    isActive: boolean;
  } | null,
  categoryKind: CategoryKind | null,
  defaultTypeIdByFlow: Map<LedgerTransactionFlowKind, string>
) {
  if (explicitType?.isActive) {
    return explicitType.id;
  }

  switch (categoryKind) {
    case 'INCOME':
      return defaultTypeIdByFlow.get('INCOME') ?? null;
    case 'EXPENSE':
      return defaultTypeIdByFlow.get('EXPENSE') ?? null;
    case 'TRANSFER':
      return defaultTypeIdByFlow.get('TRANSFER') ?? null;
    default:
      return null;
  }
}

export function buildPlannedDates(
  rule: {
    startDate: Date;
    endDate: Date | null;
    frequency: 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
    dayOfMonth: number | null;
  },
  periodStart: Date,
  periodEndExclusive: Date
) {
  switch (rule.frequency) {
    case 'WEEKLY':
      return buildWeeklyDates(rule, periodStart, periodEndExclusive);
    case 'MONTHLY':
      return buildMonthlyLikeDates(rule, periodStart, periodEndExclusive, 1);
    case 'QUARTERLY':
      return buildMonthlyLikeDates(rule, periodStart, periodEndExclusive, 3);
    case 'YEARLY':
      return buildMonthlyLikeDates(rule, periodStart, periodEndExclusive, 12);
    default:
      return [];
  }
}

function buildWeeklyDates(
  rule: {
    startDate: Date;
    endDate: Date | null;
  },
  periodStart: Date,
  periodEndExclusive: Date
) {
  const start = toUtcDateOnly(rule.startDate);
  const ruleEnd = rule.endDate ? toUtcDateOnly(rule.endDate) : null;
  const periodStartDay = toUtcDateOnly(periodStart);
  const periodEndDay = toUtcDateOnly(periodEndExclusive);
  const dates: Date[] = [];

  // 규칙의 나이와 무관하게 조회 기간에 걸치는 첫 주부터 계산한다.
  const elapsedWeeks = Math.max(
    0,
    Math.ceil((periodStartDay.getTime() - start.getTime()) / (7 * DAY_MS))
  );
  let cursor = addDays(start, elapsedWeeks * 7);
  while (cursor < periodEndDay && (!ruleEnd || cursor <= ruleEnd)) {
    dates.push(cursor);
    cursor = addDays(cursor, 7);
  }

  return dates;
}

function buildMonthlyLikeDates(
  rule: {
    startDate: Date;
    endDate: Date | null;
    dayOfMonth: number | null;
  },
  periodStart: Date,
  periodEndExclusive: Date,
  monthInterval: number
) {
  const start = toUtcDateOnly(rule.startDate);
  const ruleEnd = rule.endDate ? toUtcDateOnly(rule.endDate) : null;
  const periodStartDay = toUtcDateOnly(periodStart);
  const periodEndDay = toUtcDateOnly(periodEndExclusive);
  const preferredDay = Math.max(1, rule.dayOfMonth ?? start.getUTCDate());
  const dates: Date[] = [];

  const elapsedMonths =
    (periodStartDay.getUTCFullYear() - start.getUTCFullYear()) * 12 +
    periodStartDay.getUTCMonth() -
    start.getUTCMonth();
  const intervals = Math.max(0, Math.floor(elapsedMonths / monthInterval));
  let cursor = createMonthDate(
    start.getUTCFullYear(),
    start.getUTCMonth() + intervals * monthInterval,
    preferredDay
  );
  if (cursor < start || cursor < periodStartDay) {
    cursor = addMonths(cursor, monthInterval, preferredDay);
  }

  while (cursor < periodEndDay && (!ruleEnd || cursor <= ruleEnd)) {
    dates.push(cursor);
    cursor = addMonths(cursor, monthInterval, preferredDay);
  }

  return dates;
}

function toUtcDateOnly(value: Date) {
  return new Date(
    Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate())
  );
}

function addDays(value: Date, days: number) {
  return new Date(value.getTime() + days * DAY_MS);
}

function addMonths(value: Date, months: number, preferredDay: number) {
  const year = value.getUTCFullYear();
  const month = value.getUTCMonth() + months;

  return createMonthDate(year, month, preferredDay);
}

function createMonthDate(year: number, month: number, preferredDay: number) {
  const cappedDay = Math.min(preferredDay, daysInMonth(year, month));
  return new Date(Date.UTC(year, month, cappedDay));
}

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}
