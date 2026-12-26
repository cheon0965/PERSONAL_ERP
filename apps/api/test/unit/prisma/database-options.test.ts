import assert from 'node:assert/strict';
import test from 'node:test';
import { parseDatabaseOptions } from '../../../prisma/database-options';

test('database options reject invalid or ambiguous ledger filters before accessing a database', () => {
  for (const command of ['accounting', 'posting', 'backfill'] as const) {
    for (const args of [
      ['--ledger-id'],
      ['--ledger-id', ' '],
      ['--ledger-id='],
      ['--ledger-id', '--report', 'out.json'],
      ['--ledger-id', 'one', '--ledger-id', 'two'],
      ['--ledger-Id', 'one'],
      ['--report', '']
    ]) {
      assert.throws(() => parseDatabaseOptions(command, args));
    }
    assert.equal(
      parseDatabaseOptions(command, ['--ledger-id=one']).ledgerId,
      'one'
    );
  }
  assert.throws(() => parseDatabaseOptions('posting', ['--apply']));
});

test('official snapshot repair requires both an explicit reason and confirmation', () => {
  const flag = '--confirm-official-snapshot-rewrite';
  for (const args of [
    ['--apply'],
    ['--apply', flag],
    ['--apply', '--reason', '검증'],
    ['--apply', flag, '--reason', ' '],
    ['--apply', '--reason', flag]
  ]) {
    assert.throws(() => parseDatabaseOptions('accounting', args));
  }
  const options = parseDatabaseOptions('accounting', [
    '--apply',
    '--reason',
    '회계 자료 검토',
    flag,
    '--ledger-id',
    'one'
  ]);
  assert.equal(options.apply, true);
  assert.equal(options.reason, '회계 자료 검토');
  assert.equal(options.ledgerId, 'one');
});
