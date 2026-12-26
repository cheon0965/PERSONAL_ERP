import assert from 'node:assert/strict';
import test from 'node:test';
import { RecurrenceFrequency } from '@prisma/client';
import { CreateRecurringRuleUseCase } from '../../../src/modules/recurring-rules/public';
import { DeleteRecurringRuleUseCase } from '../../../src/modules/recurring-rules/public';
import { ListRecurringRulesUseCase } from '../../../src/modules/recurring-rules/public';
import { UpdateRecurringRuleUseCase } from '../../../src/modules/recurring-rules/public';
import {
  InsuranceManagedRecurringRuleError,
  MissingOwnedRecurringRuleReferenceError,
  prepareRecurringRuleSchedule
} from '../../../src/modules/recurring-rules/public';

const createRecurringRuleCommand = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  ledgerId: 'ledger-1',
  title: 'Phone bill',
  fundingAccountId: 'acc-1',
  categoryId: 'cat-1',
  amountWon: 75000,
  frequency: RecurrenceFrequency.MONTHLY,
  dayOfMonth: 10,
  startDate: '2026-03-10',
  isActive: true
};

test('CreateRecurringRuleUseCase persists a rule after ownership checks pass', async () => {
  const calls: Array<Record<string, unknown>> = [];
  const recurringRuleStore = {
    findAllInWorkspace: async () => [],
    createInWorkspace: async (record: Record<string, unknown>) => {
      calls.push(record);
      return {
        id: 'rr-1',
        ...record,
        nextRunDate: new Date('2026-03-10T00:00:00.000Z'),
        linkedInsurancePolicyId: null,
        account: { name: 'Main checking' },
        category: { name: 'Fuel' }
      };
    }
  };
  const referenceOwnership = {
    fundingAccountExistsInWorkspace: async () => true,
    categoryExistsInWorkspace: async () => true
  };

  const useCase = new CreateRecurringRuleUseCase(
    recurringRuleStore as never,
    referenceOwnership as never
  );

  const result = await useCase.execute(createRecurringRuleCommand);

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    userId: 'user-1',
    tenantId: 'tenant-1',
    ledgerId: 'ledger-1',
    title: 'Phone bill',
    accountId: 'acc-1',
    ledgerTransactionTypeId: undefined,
    counterpartyFundingAccountId: undefined,
    fundingAccountDirection: undefined,
    categoryId: 'cat-1',
    amountWon: 75000,
    frequency: RecurrenceFrequency.MONTHLY,
    dayOfMonth: 10,
    startDate: new Date('2026-03-10T00:00:00.000Z'),
    endDate: undefined,
    isActive: true,
    nextRunDate: new Date('2026-03-10T00:00:00.000Z')
  });
  assert.deepEqual(result, {
    id: 'rr-1',
    title: 'Phone bill',
    amountWon: 75000,
    frequency: RecurrenceFrequency.MONTHLY,
    nextRunDate: '2026-03-10',
    linkedInsurancePolicyId: null,
    ledgerTransactionTypeId: undefined,
    ledgerTransactionTypeName: undefined,
    fundingAccountDirection: undefined,
    fundingAccountName: 'Main checking',
    counterpartyFundingAccountId: undefined,
    counterpartyFundingAccountName: null,
    categoryName: 'Fuel',
    isActive: true
  });
});

test('CreateRecurringRuleUseCase rejects missing funding accounts', async () => {
  const recurringRuleStore = {
    findAllInWorkspace: async () => [],
    createInWorkspace: async () => ({})
  };
  const referenceOwnership = {
    fundingAccountExistsInWorkspace: async () => false,
    categoryExistsInWorkspace: async () => true
  };

  const useCase = new CreateRecurringRuleUseCase(
    recurringRuleStore as never,
    referenceOwnership as never
  );

  await assert.rejects(
    () => useCase.execute(createRecurringRuleCommand),
    (error: unknown) =>
      error instanceof MissingOwnedRecurringRuleReferenceError &&
      error.message === 'Funding account not found'
  );
});

test('CreateRecurringRuleUseCase rejects missing categories', async () => {
  const recurringRuleStore = {
    findAllInWorkspace: async () => [],
    createInWorkspace: async () => ({})
  };
  const referenceOwnership = {
    fundingAccountExistsInWorkspace: async () => true,
    categoryExistsInWorkspace: async () => false
  };

  const useCase = new CreateRecurringRuleUseCase(
    recurringRuleStore as never,
    referenceOwnership as never
  );

  await assert.rejects(
    () => useCase.execute(createRecurringRuleCommand),
    (error: unknown) =>
      error instanceof MissingOwnedRecurringRuleReferenceError &&
      error.message === 'Category not found'
  );
});

test('ListRecurringRulesUseCase maps stored rules into the shared response shape', async () => {
  const recurringRuleStore = {
    findAllInWorkspace: async () => [
      {
        id: 'rr-1',
        title: 'Phone bill',
        amountWon: 75000,
        frequency: RecurrenceFrequency.MONTHLY,
        nextRunDate: new Date('2026-03-10T00:00:00.000Z'),
        isActive: true,
        linkedInsurancePolicyId: null,
        account: { name: 'Main checking' },
        category: { name: 'Fuel' }
      }
    ],
    createInWorkspace: async () => {
      throw new Error('createInWorkspace should not be called');
    }
  };

  const useCase = new ListRecurringRulesUseCase(recurringRuleStore as never);
  const result = await useCase.execute({
    tenantId: 'tenant-1',
    ledgerId: 'ledger-1'
  });

  assert.deepEqual(result, [
    {
      id: 'rr-1',
      title: 'Phone bill',
      amountWon: 75000,
      frequency: RecurrenceFrequency.MONTHLY,
      nextRunDate: '2026-03-10',
      linkedInsurancePolicyId: null,
      ledgerTransactionTypeId: undefined,
      ledgerTransactionTypeName: undefined,
      fundingAccountDirection: undefined,
      fundingAccountName: 'Main checking',
      counterpartyFundingAccountId: undefined,
      counterpartyFundingAccountName: null,
      categoryName: 'Fuel',
      isActive: true
    }
  ]);
});

test('prepareRecurringRuleSchedule rejects a reversed range and accepts an inclusive end date', () => {
  assert.throws(
    () =>
      prepareRecurringRuleSchedule({
        startDate: '2026-03-11',
        endDate: '2026-03-10'
      }),
    /종료일은 시작일보다 빠를 수 없습니다/
  );
  const sameDay = prepareRecurringRuleSchedule({
    startDate: '2026-03-11',
    endDate: '2026-03-11'
  });
  assert.deepEqual(sameDay.startDate, sameDay.endDate);
});

test('prepareRecurringRuleSchedule keeps the initial recurrence policy intentionally small', () => {
  assert.deepEqual(
    prepareRecurringRuleSchedule({
      startDate: '2026-03-10',
      endDate: '2026-12-10'
    }),
    {
      startDate: new Date('2026-03-10T00:00:00.000Z'),
      endDate: new Date('2026-12-10T00:00:00.000Z'),
      isActive: true,
      nextRunDate: new Date('2026-03-10T00:00:00.000Z')
    }
  );
});

const updateRecurringRuleCommand = {
  recurringRuleId: 'rr-1',
  tenantId: 'tenant-1',
  ledgerId: 'ledger-1',
  title: 'Phone bill revised',
  fundingAccountId: 'acc-1',
  categoryId: 'cat-1',
  amountWon: 88000,
  frequency: RecurrenceFrequency.MONTHLY,
  dayOfMonth: 15,
  startDate: '2026-03-15',
  endDate: '2026-12-15',
  isActive: false
};

test('UpdateRecurringRuleUseCase persists updated schedule data after ownership checks pass', async () => {
  const calls: Array<Record<string, unknown>> = [];
  const recurringRuleStore = {
    findAllInWorkspace: async () => [],
    findByIdInWorkspace: async () => ({
      id: 'rr-1',
      title: 'Phone bill',
      accountId: 'acc-1',
      categoryId: 'cat-1c',
      amountWon: 75000,
      frequency: RecurrenceFrequency.MONTHLY,
      dayOfMonth: 10,
      startDate: new Date('2026-03-10T00:00:00.000Z'),
      endDate: null,
      nextRunDate: new Date('2026-03-10T00:00:00.000Z'),
      isActive: true,
      linkedInsurancePolicyId: null
    }),
    createInWorkspace: async () => {
      throw new Error('createInWorkspace should not be called');
    },
    updateInWorkspace: async (
      _tenantId: string,
      _ledgerId: string,
      record: Record<string, unknown>
    ) => {
      calls.push(record);
      return {
        id: 'rr-1',
        title: 'Phone bill revised',
        amountWon: 88000,
        frequency: RecurrenceFrequency.MONTHLY,
        nextRunDate: new Date('2026-03-15T00:00:00.000Z'),
        isActive: false,
        linkedInsurancePolicyId: null,
        account: { name: 'Main checking' },
        category: { name: 'Fuel' }
      };
    }
  };
  const referenceOwnership = {
    fundingAccountExistsInWorkspace: async () => true,
    categoryExistsInWorkspace: async () => true
  };

  const useCase = new UpdateRecurringRuleUseCase(
    recurringRuleStore as never,
    referenceOwnership as never
  );

  const result = await useCase.execute(updateRecurringRuleCommand);

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    id: 'rr-1',
    title: 'Phone bill revised',
    accountId: 'acc-1',
    ledgerTransactionTypeId: undefined,
    counterpartyFundingAccountId: undefined,
    fundingAccountDirection: undefined,
    categoryId: 'cat-1',
    amountWon: 88000,
    frequency: RecurrenceFrequency.MONTHLY,
    dayOfMonth: 15,
    startDate: new Date('2026-03-15T00:00:00.000Z'),
    endDate: new Date('2026-12-15T00:00:00.000Z'),
    isActive: false,
    nextRunDate: new Date('2026-03-15T00:00:00.000Z')
  });
  assert.deepEqual(result, {
    id: 'rr-1',
    title: 'Phone bill revised',
    amountWon: 88000,
    frequency: RecurrenceFrequency.MONTHLY,
    nextRunDate: '2026-03-15',
    linkedInsurancePolicyId: null,
    ledgerTransactionTypeId: undefined,
    ledgerTransactionTypeName: undefined,
    fundingAccountDirection: undefined,
    fundingAccountName: 'Main checking',
    counterpartyFundingAccountId: undefined,
    counterpartyFundingAccountName: null,
    categoryName: 'Fuel',
    isActive: false
  });
});

test('UpdateRecurringRuleUseCase rejects missing categories on update', async () => {
  const recurringRuleStore = {
    findAllInWorkspace: async () => [],
    findByIdInWorkspace: async () => ({
      id: 'rr-1',
      title: 'Phone bill',
      accountId: 'acc-1',
      categoryId: 'cat-1c',
      amountWon: 75000,
      frequency: RecurrenceFrequency.MONTHLY,
      dayOfMonth: 10,
      startDate: new Date('2026-03-10T00:00:00.000Z'),
      endDate: null,
      nextRunDate: new Date('2026-03-10T00:00:00.000Z'),
      isActive: true,
      linkedInsurancePolicyId: null
    }),
    createInWorkspace: async () => ({}),
    updateInWorkspace: async () => ({})
  };
  const referenceOwnership = {
    fundingAccountExistsInWorkspace: async () => true,
    categoryExistsInWorkspace: async () => false
  };

  const useCase = new UpdateRecurringRuleUseCase(
    recurringRuleStore as never,
    referenceOwnership as never
  );

  await assert.rejects(
    () => useCase.execute(updateRecurringRuleCommand),
    (error: unknown) =>
      error instanceof MissingOwnedRecurringRuleReferenceError &&
      error.message === 'Category not found'
  );
});

test('UpdateRecurringRuleUseCase rejects recurring rules managed by insurance policies', async () => {
  const recurringRuleStore = {
    findAllInWorkspace: async () => [],
    findByIdInWorkspace: async () => ({
      id: 'rr-1',
      title: 'Phone bill',
      accountId: 'acc-1',
      categoryId: 'cat-1c',
      amountWon: 75000,
      frequency: RecurrenceFrequency.MONTHLY,
      dayOfMonth: 10,
      startDate: new Date('2026-03-10T00:00:00.000Z'),
      endDate: null,
      nextRunDate: new Date('2026-03-10T00:00:00.000Z'),
      isActive: true,
      linkedInsurancePolicyId: 'policy-1'
    }),
    createInWorkspace: async () => {
      throw new Error('createInWorkspace should not be called');
    },
    updateInWorkspace: async () => {
      throw new Error('updateInWorkspace should not be called');
    }
  };
  const referenceOwnership = {
    fundingAccountExistsInWorkspace: async () => true,
    categoryExistsInWorkspace: async () => true
  };

  const useCase = new UpdateRecurringRuleUseCase(
    recurringRuleStore as never,
    referenceOwnership as never
  );

  await assert.rejects(
    () => useCase.execute(updateRecurringRuleCommand),
    (error: unknown) =>
      error instanceof InsuranceManagedRecurringRuleError &&
      error.insurancePolicyId === 'policy-1'
  );
});

test('DeleteRecurringRuleUseCase deletes an existing recurring rule', async () => {
  const calls: Array<Record<string, string>> = [];
  const recurringRuleStore = {
    findByIdInWorkspace: async () => ({
      id: 'rr-1',
      title: 'Phone bill',
      accountId: 'acc-1',
      categoryId: 'cat-1',
      amountWon: 75000,
      frequency: RecurrenceFrequency.MONTHLY,
      dayOfMonth: 10,
      startDate: new Date('2026-03-10T00:00:00.000Z'),
      endDate: null,
      nextRunDate: new Date('2026-03-10T00:00:00.000Z'),
      isActive: true,
      linkedInsurancePolicyId: null
    }),
    deleteInWorkspace: async (
      tenantId: string,
      ledgerId: string,
      recurringRuleId: string
    ) => {
      calls.push({ tenantId, ledgerId, recurringRuleId });
      return true;
    }
  };

  const useCase = new DeleteRecurringRuleUseCase(recurringRuleStore as never);
  const result = await useCase.execute({
    tenantId: 'tenant-1',
    ledgerId: 'ledger-1',
    recurringRuleId: 'rr-1'
  });

  assert.equal(result, true);
  assert.deepEqual(calls, [
    {
      tenantId: 'tenant-1',
      ledgerId: 'ledger-1',
      recurringRuleId: 'rr-1'
    }
  ]);
});

test('DeleteRecurringRuleUseCase returns false when the recurring rule is missing', async () => {
  const recurringRuleStore = {
    findByIdInWorkspace: async () => null,
    deleteInWorkspace: async () => true
  };

  const useCase = new DeleteRecurringRuleUseCase(recurringRuleStore as never);
  const result = await useCase.execute({
    tenantId: 'tenant-1',
    ledgerId: 'ledger-1',
    recurringRuleId: 'missing-rule'
  });

  assert.equal(result, false);
});

test('DeleteRecurringRuleUseCase rejects recurring rules managed by insurance policies', async () => {
  const recurringRuleStore = {
    findByIdInWorkspace: async () => ({
      id: 'rr-1',
      title: 'Phone bill',
      accountId: 'acc-1',
      categoryId: 'cat-1',
      amountWon: 75000,
      frequency: RecurrenceFrequency.MONTHLY,
      dayOfMonth: 10,
      startDate: new Date('2026-03-10T00:00:00.000Z'),
      endDate: null,
      nextRunDate: new Date('2026-03-10T00:00:00.000Z'),
      isActive: true,
      linkedInsurancePolicyId: 'policy-1'
    }),
    deleteInWorkspace: async () => {
      throw new Error('deleteInWorkspace should not be called');
    }
  };

  const useCase = new DeleteRecurringRuleUseCase(recurringRuleStore as never);

  await assert.rejects(
    () =>
      useCase.execute({
        tenantId: 'tenant-1',
        ledgerId: 'ledger-1',
        recurringRuleId: 'rr-1'
      }),
    (error: unknown) =>
      error instanceof InsuranceManagedRecurringRuleError &&
      error.insurancePolicyId === 'policy-1'
  );
});
