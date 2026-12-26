import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPlannedDates } from '../../../src/modules/plan-items/domain/plan-item-generation.policy';

test('Old weekly rules include the last due day, even after 400 occurrences', () => {
  const dates = buildPlannedDates(
    {
      startDate: new Date('2010-01-04'),
      endDate: new Date('2026-03-16'),
      frequency: 'WEEKLY',
      dayOfMonth: null
    },
    new Date('2026-03-01'),
    new Date('2026-04-01')
  );
  assert.deepEqual(
    dates.map((value) => value.toISOString().slice(0, 10)),
    ['2026-03-02', '2026-03-09', '2026-03-16']
  );
});

test('Month-end clipping recovers the preferred day and keeps quarterly alignment', () => {
  const monthly = {
    startDate: new Date('1980-01-31'),
    endDate: null,
    frequency: 'MONTHLY' as const,
    dayOfMonth: 31
  };
  for (const frequency of ['MONTHLY', 'QUARTERLY'] as const) {
    const dates = buildPlannedDates(
      { ...monthly, frequency },
      new Date('2024-02-01'),
      new Date('2024-05-01')
    );
    assert.deepEqual(
      dates.map((value) => value.toISOString().slice(0, 10)),
      frequency === 'MONTHLY'
        ? ['2024-02-29', '2024-03-31', '2024-04-30']
        : ['2024-04-30']
    );
  }
});
