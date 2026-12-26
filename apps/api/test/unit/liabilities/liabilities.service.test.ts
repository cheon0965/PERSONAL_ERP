import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BadRequestException,
  ConflictException,
  NotFoundException
} from '@nestjs/common';
import { linkRepaymentPlan } from '../../../src/modules/liabilities/services/link-repayment-plan';
import { AppError } from '../../../src/common/application/errors/app-error';
import type { AuthenticatedUser } from '@personal-erp/contracts';
import { LiabilitiesService } from '../../../src/modules/liabilities/services/liabilities.service';

const authenticatedUser: AuthenticatedUser = {
  id: 'user-1',
  email: 'owner@example.com',
  name: 'Owner',
  currentWorkspace: {
    tenant: {
      id: 'tenant-1',
      slug: 'tenant-1',
      name: 'Tenant 1',
      status: 'ACTIVE'
    },
    membership: {
      id: 'membership-1',
      role: 'OWNER',
      status: 'ACTIVE'
    },
    ledger: {
      id: 'ledger-1',
      name: 'Main ledger',
      baseCurrency: 'KRW',
      timezone: 'Asia/Seoul',
      status: 'ACTIVE'
    }
  }
};

const baseAgreementInput = {
  lenderName: 'Bank',
  productName: 'Loan',
  principalAmount: 10_000_000,
  borrowedAt: '2026-02-28',
  maturityDate: null,
  interestRateType: 'FIXED' as const,
  repaymentMethod: 'MANUAL' as const,
  defaultFundingAccountId: 'account-1'
};

function principalFixture() {
  const agreement = {
    id: 'agreement',
    lenderName: 'Bank',
    productName: 'Loan',
    status: 'ACTIVE',
    principalAmount: 1_000
  };
  const schedule = (
    id: string,
    day: number,
    principalAmount: number,
    status: string
  ) => ({
    id,
    liabilityAgreementId: agreement.id,
    agreement,
    principalAmount,
    status,
    interestAmount: 0,
    feeAmount: 0,
    totalAmount: principalAmount,
    dueDate: new Date(Date.UTC(2026, 2, day)),
    updatedAt: new Date(),
    postedJournalEntryId: null,
    linkedPlanItemId: null
  });
  const current = schedule('current', 2, 300, 'SCHEDULED');
  const schedules = [
    schedule('posted', 1, 400, 'POSTED'),
    current,
    schedule('skipped', 3, 500, 'SKIPPED'),
    schedule('cancelled', 4, 500, 'CANCELLED')
  ];
  let locked = false;
  const tx = {
    $queryRaw: async (sql: TemplateStringsArray, ...values: unknown[]) => {
      assert.match(sql.join('?'), /LiabilityAgreement[\s\S]+FOR UPDATE/);
      assert.deepEqual(values, [agreement.id, 'tenant-1', 'ledger-1']);
      locked = true;
      return [agreement];
    },
    liabilityRepaymentSchedule: {
      findMany: async ({ where }: { where: { id?: { not: string } } }) => {
        assert.ok(locked);
        return schedules.filter((item) => item.id !== where.id?.not);
      },
      create: async ({ data }: { data: typeof current }) => ({
        ...data,
        id: 'new',
        agreement
      }),
      updateMany: async ({ data }: { data: Partial<typeof current> }) => {
        Object.assign(current, data);
        return { count: 1 };
      },
      findFirstOrThrow: async () => current
    }
  };
  return new LiabilitiesService(
    {
      liabilityAgreement: {
        findFirst: async ({ where }: { where: { id?: unknown } }) =>
          typeof where.id === 'string' ? agreement : null
      },
      liabilityRepaymentSchedule: { findFirst: async () => current },
      account: { findFirst: async () => ({ id: 'account-1' }) },
      accountSubject: {
        findFirst: async () => ({
          id: 'subject',
          subjectKind: 'LIABILITY',
          isActive: true
        })
      },
      $transaction: async (run: (client: typeof tx) => Promise<unknown>) => {
        locked = false;
        return run(tx);
      }
    } as never,
    {} as never
  );
}

test('Principal includes posted and pending installments but excludes cancelled amounts, interest and fees', async () => {
  const service = principalFixture();
  const input = {
    dueDate: '2026-03-05',
    principalAmount: 300,
    interestAmount: 90,
    feeAmount: 10
  };
  const result = await service.createRepayment(
    authenticatedUser,
    'agreement',
    input
  );
  assert.equal(result.totalAmount, 400);
  await assert.rejects(
    () =>
      service.createRepayment(authenticatedUser, 'agreement', {
        ...input,
        principalAmount: 301
      }),
    /계약 원금을 초과/
  );
  await assert.rejects(
    () =>
      service.createRepayment(authenticatedUser, 'agreement', {
        ...input,
        dueDate: '2026-03-03'
      }),
    ConflictException
  );
  await assert.rejects(
    () =>
      service.createRepayment(authenticatedUser, 'agreement', {
        ...input,
        principalAmount: Number.MAX_SAFE_INTEGER
      }),
    BadRequestException
  );
});

test('Editing a repayment replaces its principal once and reducing the agreement cannot undercut its schedules', async () => {
  const service = principalFixture();
  const edit = (principalAmount: number, dueDate = '2026-03-02') =>
    service.updateRepayment(authenticatedUser, 'agreement', 'current', {
      principalAmount,
      dueDate
    });
  assert.equal((await edit(600)).principalAmount, 600);
  await assert.rejects(() => edit(601), /계약 원금을 초과/);
  await assert.rejects(() => edit(100, '2026-03-01'), ConflictException);
  await assert.rejects(
    () =>
      service.updateAgreement(authenticatedUser, 'agreement', {
        ...baseAgreementInput,
        principalAmount: 999
      }),
    /계약 원금을 초과/
  );
});

function reversalFixture(failure?: 'plan' | 'schedule' | 'closed') {
  const scope = { tenantId: 'tenant-1', ledgerId: 'ledger-1' };
  const agreement = {
    status: 'ACTIVE',
    lenderName: 'Bank',
    productName: 'Loan',
    principalAmount: 1_000
  };
  const transaction = {
    id: 'transaction',
    status: 'CORRECTED',
    title: 'Repayment',
    postedJournalEntry: { id: 'original', status: 'REVERSED' }
  };
  const originalPlan = {
    status: 'MATCHED',
    periodId: 'previous',
    updatedAt: new Date(),
    matchedCollectedTransaction: transaction
  };
  const repayment = {
    id: 'repayment',
    agreement,
    liabilityAgreementId: 'agreement',
    dueDate: new Date('2026-04-15'),
    principalAmount: 110,
    interestAmount: 0,
    feeAmount: 0,
    totalAmount: 110,
    updatedAt: new Date(),
    status: 'MATCHED',
    linkedPlanItemId: 'original-plan',
    linkedPlanItem: originalPlan,
    postedJournalEntryId: null,
    postedJournalEntry: null,
    memo: null
  };
  const locks: string[] = [];
  let skipped = false;
  const tx = {
    $queryRaw: async (sql: TemplateStringsArray, id: string) => {
      locks.push(id);
      const query = sql.join('?');
      assert.match(query, /FOR UPDATE/);
      if (id === 'agreement') return [agreement];
      if (id === 'previous') assert.doesNotMatch(query, /status IN/);
      if (id === 'current') {
        assert.match(query, /status IN/);
        if (failure === 'closed') return [];
      }
      return [{ id }];
    },
    planItem: {
      updateMany: async ({
        where,
        data
      }: {
        where: unknown;
        data: unknown;
      }) => {
        assert.deepEqual(where, {
          ...scope,
          id: 'original-plan',
          periodId: originalPlan.periodId,
          status: 'MATCHED',
          updatedAt: originalPlan.updatedAt,
          matchedCollectedTransaction: {
            is: {
              ...scope,
              id: 'transaction',
              status: 'CORRECTED',
              postedJournalEntry: {
                is: { ...scope, id: 'original', status: 'REVERSED' }
              }
            }
          }
        });
        assert.deepEqual(data, { status: 'SKIPPED' });
        if (failure === 'plan') return { count: 0 };
        skipped = true;
        return { count: 1 };
      }
    },
    liabilityRepaymentSchedule: {
      findMany: async () => [],
      updateMany: async ({
        where,
        data
      }: {
        where: unknown;
        data: { linkedPlanItemId: null; status: string };
      }) => {
        assert.ok(skipped);
        assert.deepEqual(where, {
          ...scope,
          id: 'repayment',
          liabilityAgreementId: 'agreement',
          status: 'MATCHED',
          linkedPlanItemId: 'original-plan',
          postedJournalEntryId: null,
          updatedAt: repayment.updatedAt
        });
        assert.equal(data.linkedPlanItemId, null);
        assert.equal(data.status, 'SCHEDULED');
        if (failure === 'schedule') return { count: 0 };
        Object.assign(repayment, data, { linkedPlanItem: null });
        return { count: 1 };
      },
      findFirstOrThrow: async () => repayment
    }
  };
  const service = new LiabilitiesService(
    {
      liabilityAgreement: { findFirst: async () => agreement },
      liabilityRepaymentSchedule: {
        findFirst: async () => repayment,
        findMany: async () => [repayment]
      },
      $transaction: async (run: (client: typeof tx) => Promise<unknown>) => {
        try {
          return await run(tx);
        } catch (error) {
          skipped = false;
          throw error;
        }
      }
    } as never,
    {
      assertCollectingDateAllowed: async (
        _workspace: unknown,
        date: string
      ) => {
        assert.equal(date, '2026-05-15');
        return { id: 'current' };
      }
    } as never
  );
  const edit = (status?: 'SCHEDULED' | 'CANCELLED') =>
    service.updateRepayment(authenticatedUser, 'agreement', 'repayment', {
      dueDate: '2026-05-15',
      principalAmount: 120,
      status
    });
  return {
    edit,
    locks,
    transaction,
    originalPlan,
    skipped: () => skipped,
    read: async () =>
      (await service.findRepayments(authenticatedUser, 'agreement'))[0]!
  };
}

test('a reversal can move from a closed period to an open one while keeping the original transaction and journal', async () => {
  const fixture = reversalFixture();
  assert.equal((await fixture.read()).canRescheduleAfterReversal, true);
  const saved = await fixture.edit();
  assert.deepEqual(fixture.locks, ['previous', 'current', 'agreement']);
  assert.ok(fixture.skipped());
  assert.equal(saved.status, 'SCHEDULED');
  assert.equal(saved.linkedPlanItemId, null);
  assert.equal(saved.matchedCollectedTransactionId, null);
  assert.equal(saved.canRescheduleAfterReversal, false);
  assert.equal(saved.dueDate, '2026-05-15');
  assert.equal(saved.totalAmount, 120);
  assert.equal(fixture.transaction.status, 'CORRECTED');
  assert.equal(fixture.transaction.postedJournalEntry.status, 'REVERSED');
});

test('a regular match and a direct correction stay locked, and a reversed match can only return to scheduled', async () => {
  const fixture = reversalFixture();
  await assert.rejects(() => fixture.edit('CANCELLED'), BadRequestException);
  fixture.transaction.status = 'READY_TO_POST';
  assert.equal((await fixture.read()).canRescheduleAfterReversal, false);
  await assert.rejects(() => fixture.edit(), ConflictException);
  fixture.transaction.status = 'CORRECTED';
  fixture.transaction.postedJournalEntry.status = 'SUPERSEDED';
  assert.equal((await fixture.read()).canRescheduleAfterReversal, false);
  await assert.rejects(() => fixture.edit(), ConflictException);
  assert.deepEqual(fixture.locks, []);
});

test('rescheduling rolls back when the target closes or the plan or schedule changes concurrently', async () => {
  for (const failure of ['closed', 'plan', 'schedule'] as const) {
    const fixture = reversalFixture(failure);
    fixture.originalPlan.periodId = 'current';
    await assert.rejects(
      () => fixture.edit('SCHEDULED'),
      (error: unknown) =>
        failure === 'closed'
          ? error instanceof AppError && error.kind === 'conflict'
          : error instanceof ConflictException
    );
    assert.deepEqual(
      fixture.locks,
      failure === 'closed' ? ['current'] : ['current', 'agreement']
    );
    assert.equal(fixture.skipped(), false);
    assert.equal((await fixture.read()).linkedPlanItemId, 'original-plan');
  }
});

test('Manual repayment plan generation aborts if the period closes after the initial date check', async () => {
  const service = new LiabilitiesService(
    {
      liabilityRepaymentSchedule: {
        findFirst: async () => ({
          id: 'repayment',
          status: 'SCHEDULED',
          totalAmount: 500,
          dueDate: new Date('2026-03-01'),
          agreement: {
            status: 'ACTIVE',
            lenderName: 'Bank',
            productName: 'Loan'
          }
        })
      },
      ledgerTransactionType: { findFirst: async () => ({ id: 'expense' }) },
      $transaction: async (run: (client: unknown) => Promise<unknown>) =>
        run({ $queryRaw: async () => [] })
    } as never,
    { assertCollectingDateAllowed: async () => ({ id: 'period' }) } as never
  );
  await assert.rejects(
    () => service.generatePlanItem(authenticatedUser, 'agreement', 'repayment'),
    (error: unknown) => error instanceof AppError && error.kind === 'conflict'
  );
});

test('Repayment status cannot bypass plan generation or journal posting', async () => {
  const service = new LiabilitiesService(
    {
      liabilityRepaymentSchedule: {
        findFirst: async () => ({ id: 'repayment', status: 'SCHEDULED' })
      }
    } as never,
    {} as never
  );
  for (const status of ['PLANNED', 'MATCHED', 'POSTED'] as const) {
    await assert.rejects(
      () =>
        service.updateRepayment(authenticatedUser, 'agreement', 'repayment', {
          dueDate: '2026-03-01',
          principalAmount: 500,
          status
        }),
      BadRequestException
    );
  }
});

function subjectFixture(existingAccount: string | null, conflicting = false) {
  const subject = {
    tenantId: 'tenant-1',
    ledgerId: 'ledger-1',
    code: '2200',
    name: '차입금',
    statementType: 'BALANCE_SHEET',
    normalSide: 'CREDIT',
    subjectKind: 'LIABILITY',
    isSystem: true
  };
  const agreement = {
    id: 'agreement',
    defaultFundingAccount: { name: 'Bank' },
    liabilityAccountSubjectId: existingAccount
  };
  let attemptedInsert = false;
  const tx = {
    $queryRaw: async () => [{}],
    liabilityRepaymentSchedule: { findMany: async () => [] },
    accountSubject: {
      createMany: async (args: {
        data: unknown[];
        skipDuplicates: boolean;
      }) => {
        assert.deepEqual(args, {
          data: [{ ...subject, sortOrder: 21 }],
          skipDuplicates: true
        });
        attemptedInsert = true;
        return { count: conflicting ? 0 : 1 };
      },
      findFirst: async ({ where }: { where: unknown }) => {
        assert.ok(attemptedInsert);
        assert.deepEqual(where, { ...subject, isActive: true });
        return conflicting ? null : { id: 'borrowings' };
      }
    },
    liabilityAgreement: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({
        ...agreement,
        ...data
      }),
      update: async ({ data }: { data: Record<string, unknown> }) => ({
        ...agreement,
        ...data
      })
    }
  };
  const service = new LiabilitiesService(
    {
      account: { findFirst: async () => ({ id: 'account-1' }) },
      accountSubject: {
        findFirst: async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          subjectKind: 'LIABILITY',
          isActive: true
        })
      },
      liabilityAgreement: {
        findFirst: async ({ where }: { where: { id?: unknown } }) =>
          where.id === agreement.id ? agreement : null
      },
      $transaction: async (run: (client: typeof tx) => Promise<unknown>) =>
        run(tx)
    } as never,
    {} as never
  );
  return { service, attemptedInsert: () => attemptedInsert };
}

test('A new agreement adds missing borrowings without overwriting an existing code', async () => {
  const normal = subjectFixture(null);
  const created = await normal.service.createAgreement(
    authenticatedUser,
    baseAgreementInput
  );
  assert.equal(created.liabilityAccountSubjectId, 'borrowings');
  const conflict = subjectFixture(null, true);
  await assert.rejects(
    () =>
      conflict.service.createAgreement(authenticatedUser, baseAgreementInput),
    ConflictException
  );
  const explicit = subjectFixture(null, true);
  const custom = await explicit.service.createAgreement(authenticatedUser, {
    ...baseAgreementInput,
    liabilityAccountSubjectId: 'custom'
  });
  assert.equal(custom.liabilityAccountSubjectId, 'custom');
  assert.equal(explicit.attemptedInsert(), false);
});

test('Editing other fields preserves legacy card, custom and unassigned accounts', async () => {
  for (const existing of ['card-payable', 'custom', null]) {
    const fixture = subjectFixture(existing);
    const saved = await fixture.service.updateAgreement(
      authenticatedUser,
      'agreement',
      baseAgreementInput
    );
    assert.equal(saved.liabilityAccountSubjectId, existing);
    assert.equal(fixture.attemptedInsert(), false);
  }
});

test('An unknown explicit liability account cannot silently fall back to the default', async () => {
  const service = new LiabilitiesService(
    {
      account: { findFirst: async () => ({ id: 'account-1' }) },
      accountSubject: {
        findFirst: async ({ where }: { where: { code?: string } }) =>
          where.code
            ? { id: 'default', isActive: true, subjectKind: 'LIABILITY' }
            : null
      }
    } as never,
    {} as never
  );
  await assert.rejects(
    () =>
      service.createAgreement(authenticatedUser, {
        ...baseAgreementInput,
        liabilityAccountSubjectId: 'foreign-subject'
      }),
    NotFoundException
  );
});

test('A second repayment plan cannot replace a link claimed by another transaction', async () => {
  const input = {
    tenantId: 'tenant-1',
    ledgerId: 'ledger-1',
    repaymentId: 'repayment',
    planItemId: 'first-plan',
    dueDate: new Date('2026-03-01'),
    amount: 500,
    fundingAccountId: 'account-1'
  };
  let existing: string | null = null;
  const tx = {
    liabilityRepaymentSchedule: {
      updateMany: async ({
        where,
        data
      }: {
        where: {
          linkedPlanItemId: string | null;
          postedJournalEntryId: string | null;
          totalAmount: number;
          dueDate: Date;
        };
        data: { linkedPlanItemId: string };
      }) => {
        assert.equal(where.postedJournalEntryId, null);
        assert.equal(where.totalAmount, input.amount);
        assert.equal(where.dueDate, input.dueDate);
        if (where.linkedPlanItemId !== existing) return { count: 0 };
        existing = data.linkedPlanItemId;
        return { count: 1 };
      }
    }
  };
  await linkRepaymentPlan(tx as never, input);
  await assert.rejects(
    () =>
      linkRepaymentPlan(tx as never, { ...input, planItemId: 'second-plan' }),
    ConflictException
  );
  assert.equal(existing, 'first-plan');
});

test('LiabilitiesService rejects non-existent calendar dates for agreements', async () => {
  const service = new LiabilitiesService({} as never, {} as never);

  await assert.rejects(
    () =>
      service.createAgreement(authenticatedUser, {
        ...baseAgreementInput,
        borrowedAt: '2026-02-31'
      }),
    BadRequestException
  );

  await assert.rejects(
    () =>
      service.createAgreement(authenticatedUser, {
        ...baseAgreementInput,
        maturityDate: '2026-04-31'
      }),
    BadRequestException
  );
});

test('LiabilitiesService rejects non-existent calendar dates for repayment schedules', async () => {
  const agreementId = ['liability', 'agreement', '1'].join('-');
  const service = new LiabilitiesService(
    {
      liabilityAgreement: {
        findFirst: async () => ({ id: agreementId, status: 'ACTIVE' })
      }
    } as never,
    {} as never
  );

  await assert.rejects(
    () =>
      service.createRepayment(authenticatedUser, agreementId, {
        dueDate: '2026-02-31',
        principalAmount: 1
      }),
    BadRequestException
  );
});
