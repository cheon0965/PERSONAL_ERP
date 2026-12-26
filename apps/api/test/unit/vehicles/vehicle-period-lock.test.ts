import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError } from '../../../src/common/application/errors/app-error';
import { VehiclesRepository } from '../../../src/modules/vehicles/repositories/vehicles.repository';

const input = {
  vehicleId: 'vehicle',
  vehicleName: '밴',
  fuelLogId: 'log',
  workspace: { tenantId: 'tenant', ledgerId: 'ledger' },
  log: {
    filledOn: '2026-03-01',
    odometerKm: 100,
    liters: 10,
    amountWon: 15000,
    unitPriceWon: 1500,
    isFullTank: true
  },
  accountingLink: {
    periodId: 'march',
    fundingAccountId: 'bank',
    categoryId: 'fuel'
  }
};

function vehicleFixture(closed: string) {
  const locks: string[] = [];
  const tx = {
    $queryRaw: async (
      sql: TemplateStringsArray,
      periodId: string,
      tenantId: string,
      ledgerId: string
    ) => {
      assert.match(
        sql.join('?'),
        /AccountingPeriod[\s\S]+status IN[\s\S]+FOR UPDATE/
      );
      assert.deepEqual([tenantId, ledgerId], ['tenant', 'ledger']);
      locks.push(periodId);
      return periodId === closed ? [] : [{ id: periodId }];
    },
    fuelLog: {
      findFirst: async () => ({
        id: 'log',
        linkedCollectedTransactionId: 'transaction'
      })
    },
    collectedTransaction: {
      findFirst: async () => ({
        id: 'transaction',
        periodId: 'february',
        status: 'READY_TO_POST',
        postedJournalEntry: null,
        matchedPlanItemId: null
      })
    }
  };
  const repository = new VehiclesRepository({
    $transaction: (run: (client: typeof tx) => Promise<unknown>) => run(tx)
  } as never);
  return { repository, locks };
}

const isConflict = (error: unknown) =>
  error instanceof AppError && error.kind === 'conflict';

test('Vehicle expenses cannot be created or moved into a period that closed during the request', async () => {
  const { repository, locks } = vehicleFixture('march');
  await assert.rejects(
    () => repository.createFuelLogForVehicle(input),
    isConflict
  );
  assert.deepEqual(locks, ['march']);
  locks.length = 0;
  await assert.rejects(() => repository.updateFuelLog(input), isConflict);
  assert.deepEqual(locks, ['february', 'march']);
});

test('Moving or unlinking a vehicle expense also respects the original period lock', async () => {
  const { repository, locks } = vehicleFixture('february');
  await assert.rejects(() => repository.updateFuelLog(input), isConflict);
  await assert.rejects(
    () => repository.updateFuelLog({ ...input, accountingLink: null }),
    isConflict
  );
  assert.deepEqual(locks, ['february', 'february']);
});
