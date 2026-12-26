import assert from 'node:assert/strict';
import test from 'node:test';
import { readWorkspaceFundingAccountLiveBalances } from '../../../src/modules/funding-accounts/readers/funding-account-live-balance.reader';

const scope = { tenantId: 'tenant', ledgerId: 'ledger' };
const march = new Date('2026-03-01T00:00:00Z');
const april = new Date('2026-04-01T00:00:00Z');

function journalLine(
  fundingAccountId: string,
  debitAmount: number,
  creditAmount: number
) {
  return {
    fundingAccountId,
    debitAmount,
    creditAmount,
    accountSubjectId: fundingAccountId === 'card' ? 'liability' : 'asset'
  };
}

function journal(
  entryDate: Date,
  line: ReturnType<typeof journalLine>,
  status = 'POSTED',
  sourceKind = 'COLLECTED_TRANSACTION'
) {
  return { periodId: 'march', entryDate, status, sourceKind, lines: [line] };
}

function pending(
  fundingAccountId: string,
  amount: number,
  occurredOn: Date,
  flowKind = 'EXPENSE'
) {
  return {
    fundingAccountId,
    amount,
    occurredOn,
    ledgerTransactionType: { flowKind },
    status: 'READY_TO_POST',
    counterpartyFundingAccountId: null,
    fundingAccountDirection: null,
    postedJournalEntry: null
  };
}

async function balances(input: {
  journals?: ReturnType<typeof journal>[];
  transactions?: Array<
    Omit<
      ReturnType<typeof pending>,
      | 'counterpartyFundingAccountId'
      | 'fundingAccountDirection'
      | 'postedJournalEntry'
    > & {
      counterpartyFundingAccountId: string | null;
      fundingAccountDirection: string | null;
      postedJournalEntry: { id: string } | null;
    }
  >;
  before?: Date;
  opening?: number;
  closing?: number;
}) {
  const client = {
    account: {
      findMany: async () => [
        { id: 'bank', type: 'BANK', balanceWon: 100_000 },
        { id: 'cash', type: 'CASH', balanceWon: 0 },
        { id: 'card', type: 'CARD', balanceWon: 30_000 }
      ]
    },
    accountingPeriod: {
      findMany: async () => [
        {
          id: 'march',
          startDate: march,
          endDate: april,
          status: input.closing === undefined ? 'OPEN' : 'LOCKED'
        }
      ]
    },
    openingBalanceSnapshot: {
      findUnique: async () =>
        input.opening === undefined ? null : { id: 'open' }
    },
    closingSnapshot: {
      findUnique: async () =>
        input.closing === undefined ? null : { id: 'close' }
    },
    balanceSnapshotLine: {
      findMany: async ({
        where
      }: {
        where: { closingSnapshotId?: string };
      }) => [
        {
          fundingAccountId: 'bank',
          balanceAmount: where.closingSnapshotId ? input.closing : input.opening
        }
      ]
    },
    accountSubject: {
      findMany: async () => [
        { id: 'asset', subjectKind: 'ASSET' },
        { id: 'liability', subjectKind: 'LIABILITY' }
      ]
    },
    collectedTransaction: { findMany: async () => input.transactions ?? [] },
    journalEntry: { findMany: async () => input.journals ?? [] }
  } as unknown as Parameters<typeof readWorkspaceFundingAccountLiveBalances>[0];
  const accounts = await readWorkspaceFundingAccountLiveBalances(
    client,
    scope,
    { before: input.before }
  );
  return Object.fromEntries(
    accounts.map((account) => [account.id, account.balanceWon])
  );
}

test('A dated opening journal replaces the stored initial amount and includes same-day entries only once', async () => {
  const february = new Date('2026-02-28T00:00:00Z');
  const result = await balances({
    journals: [
      journal(february, journalLine('bank', 1_000, 0)),
      journal(
        march,
        journalLine('bank', 100_000, 0),
        'POSTED',
        'OPENING_BALANCE'
      ),
      journal(march, journalLine('bank', 0, 20_000)),
      journal(march, journalLine('bank', 0, 7_000), 'REVERSED'),
      journal(
        march,
        journalLine('bank', 7_000, 0),
        'POSTED',
        'MANUAL_ADJUSTMENT'
      ),
      journal(march, journalLine('bank', 0, 8_000), 'SUPERSEDED')
    ],
    transactions: [
      pending('bank', 2_000, february),
      {
        ...pending('bank', 20_000, march),
        postedJournalEntry: { id: 'linked' }
      },
      { ...pending('bank', 20_000, march), status: 'POSTED' },
      { ...pending('bank', 20_000, march), status: 'CORRECTED' },
      pending('cash', 15_000, march, 'INCOME')
    ]
  });
  assert.deepEqual(result, { bank: 80_000, cash: 15_000, card: 30_000 });
});

test('Closing and opening snapshots, including zero, override stored values and apply per-account cutoffs', async () => {
  const journals = [
    journal(
      march,
      journalLine('bank', 100_000, 0),
      'POSTED',
      'OPENING_BALANCE'
    ),
    journal(march, journalLine('bank', 0, 15_000)),
    journal(april, journalLine('bank', 4_000, 0))
  ];
  const transactions = [
    {
      ...pending('cash', 5_000, march, 'TRANSFER'),
      counterpartyFundingAccountId: 'bank',
      fundingAccountDirection: 'INFLOW'
    },
    pending('bank', 1_000, april)
  ];
  const open = await balances({ opening: 120_000, transactions, journals });
  assert.deepEqual(open, { bank: 103_000, cash: 5_000, card: 30_000 });
  const closed = await balances({
    opening: 120_000,
    closing: 0,
    transactions,
    journals
  });
  assert.deepEqual(closed, { bank: 3_000, cash: 5_000, card: 30_000 });
});

test('Card spend and payment project the same debt before and after posting and incomplete transfers stay neutral', async () => {
  const collected = await balances({
    transactions: [
      pending('card', 8_000, march),
      {
        ...pending('card', 10_000, march, 'TRANSFER'),
        counterpartyFundingAccountId: 'bank',
        fundingAccountDirection: 'INFLOW'
      },
      {
        ...pending('bank', 15_000, march, 'TRANSFER'),
        counterpartyFundingAccountId: 'cash'
      },
      {
        ...pending('bank', 30_000, march, 'TRANSFER'),
        fundingAccountDirection: 'OUTFLOW'
      }
    ]
  });
  const posted = await balances({
    journals: [
      journal(march, journalLine('card', 0, 8_000)),
      {
        ...journal(march, journalLine('card', 10_000, 0)),
        lines: [journalLine('card', 10_000, 0), journalLine('bank', 0, 10_000)]
      }
    ]
  });
  assert.deepEqual(collected, { bank: 90_000, cash: 0, card: 28_000 });
  assert.deepEqual(posted, collected);
});

test('A future opening cannot replace a historical snapshot or introduce funds before an account starts', async () => {
  const journals = [
    journal(march, journalLine('bank', 0, 20_000)),
    journal(
      april,
      journalLine('bank', 300_000, 0),
      'POSTED',
      'OPENING_BALANCE'
    ),
    journal(april, journalLine('card', 0, 30_000), 'POSTED', 'OPENING_BALANCE')
  ];
  const result = await balances({ opening: 120_000, journals, before: april });
  assert.deepEqual(result, { bank: 100_000, cash: 0, card: 0 });
});
