import assert from 'node:assert/strict';
import test from 'node:test';
import { buildStatementPayloads } from '../../../src/modules/financial-statements/public';

test('Cash flow keeps receipts and payments on one bank separate, excludes opening, cards and transfers', () => {
  const bank = { id: 'bank-1', name: 'Bank', type: 'BANK' } as const;
  const wallet = { id: 'cash-1', name: 'Wallet', type: 'CASH' } as const;
  const card = { id: 'card-1', name: 'Card', type: 'CARD' } as const;
  function movement(
    journalEntryId: string,
    fundingAccount: typeof bank | typeof wallet | typeof card,
    debitAmount: number,
    creditAmount: number,
    sourceKind = 'COLLECTED_TRANSACTION'
  ) {
    return {
      id: journalEntryId + '-' + fundingAccount.id,
      journalEntryId,
      journalEntry: { sourceKind },
      fundingAccount,
      debitAmount,
      creditAmount,
      accountSubject: {
        name: 'Cash',
        code: '1010',
        subjectKind: 'ASSET' as const
      }
    };
  }
  const payloads = buildStatementPayloads({
    monthLabel: '2026-12',
    closingSnapshot: {
      totalAssetAmount: 985_000,
      totalLiabilityAmount: 0,
      totalEquityAmount: 985_000,
      periodPnLAmount: 85_000
    },
    closingLines: [],
    openingNetWorth: 900_000,
    journalLines: [
      movement('receipt', bank, 100_000, 0),
      movement('payment', bank, 0, 15_000),
      movement('transfer', bank, 0, 90_000),
      movement('transfer', wallet, 90_000, 0),
      movement('initial', bank, 500_000, 0, 'OPENING_BALANCE'),
      movement('rollover', bank, 300_000, 0, 'CARRY_FORWARD'),
      movement('card', card, 300_000, 0)
    ]
  });
  const payload = payloads.get('CASH_FLOW_SUMMARY');
  assert.deepEqual(
    payload?.summary.map((item) => item.amountWon),
    [100_000, 15_000, 85_000]
  );
  assert.deepEqual(payload?.sections[0]?.items, [
    { label: 'Bank', amountWon: -5_000 },
    { label: 'Wallet', amountWon: 90_000 }
  ]);
});

test('Net worth requires actual equity postings to explain changes beyond profit or loss', () => {
  const input = {
    monthLabel: '2026-10',
    openingNetWorth: 900_000,
    closingSnapshot: {
      totalAssetAmount: 1_000_000,
      totalLiabilityAmount: 0,
      totalEquityAmount: 1_000_000,
      periodPnLAmount: 0
    },
    closingLines: []
  };
  assert.throws(
    () => buildStatementPayloads({ ...input, journalLines: [] }),
    /자본 전표/
  );
  const statements = buildStatementPayloads({
    ...input,
    journalLines: [
      {
        id: 'line-equity',
        journalEntryId: 'opening',
        journalEntry: { sourceKind: 'OPENING_BALANCE' },
        fundingAccount: null,
        debitAmount: 0,
        creditAmount: 100_000,
        accountSubject: {
          code: '3100',
          name: 'Net assets',
          subjectKind: 'EQUITY'
        }
      }
    ]
  });
  assert.deepEqual(
    statements.get('NET_WORTH_MOVEMENT')?.summary.map((item) => item.amountWon),
    [900_000, 0, 100_000, 1_000_000]
  );
});
