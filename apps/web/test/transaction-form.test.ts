import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  CollectedTransactionDetailItem,
  FundingAccountItem,
  LedgerTransactionTypeItem
} from '@personal-erp/contracts';
import {
  buildPostingDimensionPayload,
  buildTransactionUpdate,
  mapDetailToFormInput,
  resolveTransferOptions
} from '../src/features/transactions/model/transaction-form.mapper';
import { resolveManualCollectedTransactionPostingStatus } from '../src/features/transactions/model/transaction-workflow';

test('transaction detail mapper supplies blank optional posting dimensions', () => {
  const transaction: CollectedTransactionDetailItem = {
    id: 'txn-expense',
    businessDate: '2026-05-05',
    title: '월 임차료',
    type: 'EXPENSE',
    amountWon: 620_000,
    fundingAccountId: 'acc-main',
    categoryId: 'cat-rent',
    memo: null,
    sourceKind: 'MANUAL',
    postingStatus: 'REVIEWED',
    postedJournalEntryId: null,
    postedJournalEntryNumber: null,
    matchedPlanItemId: null,
    matchedPlanItemTitle: null
  };
  const mapped = mapDetailToFormInput(transaction);

  assert.equal(mapped.ledgerTransactionTypeId, '');
  assert.equal(mapped.counterpartyFundingAccountId, '');
  assert.equal(mapped.fundingAccountDirection, '');
});

test('transaction detail mapper preserves explicit posting dimensions for edits', () => {
  const transaction: CollectedTransactionDetailItem = {
    id: 'txn-transfer',
    businessDate: '2026-05-06',
    title: '자금 이체',
    type: 'TRANSFER',
    amountWon: 300_000,
    ledgerTransactionTypeId: 'ltt-transfer',
    fundingAccountDirection: 'OUTFLOW',
    fundingAccountId: 'acc-main',
    counterpartyFundingAccountId: 'acc-reserve',
    categoryId: null,
    memo: null,
    sourceKind: 'MANUAL',
    postingStatus: 'READY_TO_POST',
    postedJournalEntryId: null,
    postedJournalEntryNumber: null,
    matchedPlanItemId: null,
    matchedPlanItemTitle: null
  };

  assert.deepEqual(mapDetailToFormInput(transaction), {
    title: '자금 이체',
    amountWon: 300_000,
    businessDate: '2026-05-06',
    type: 'TRANSFER',
    ledgerTransactionTypeId: 'ltt-transfer',
    accountId: 'acc-main',
    counterpartyFundingAccountId: 'acc-reserve',
    fundingAccountDirection: 'OUTFLOW',
    categoryId: '',
    memo: ''
  });
});

test('transfers send selected dimensions on create and edit, without carrying them over to expenses', () => {
  const postingDimensions = {
    type: 'TRANSFER' as const,
    accountId: 'acc-main',
    ledgerTransactionTypeId: 'ltt-transfer',
    counterpartyFundingAccountId: 'acc-reserve',
    fundingAccountDirection: 'OUTFLOW' as const
  };
  const initialTransaction = {
    type: 'TRANSFER' as const,
    fundingAccountId: 'acc-main'
  };

  assert.deepEqual(
    buildPostingDimensionPayload(postingDimensions, initialTransaction),
    {
      ledgerTransactionTypeId: 'ltt-transfer',
      counterpartyFundingAccountId: 'acc-reserve',
      fundingAccountDirection: 'OUTFLOW'
    }
  );
  assert.deepEqual(
    buildPostingDimensionPayload(
      { ...postingDimensions, type: 'EXPENSE' },
      initialTransaction
    ),
    {}
  );
  assert.deepEqual(buildPostingDimensionPayload(postingDimensions, null), {
    ledgerTransactionTypeId: 'ltt-transfer',
    counterpartyFundingAccountId: 'acc-reserve',
    fundingAccountDirection: 'OUTFLOW'
  });
  assert.deepEqual(
    buildPostingDimensionPayload(
      {
        ...postingDimensions,
        accountId: 'acc-other',
        fundingAccountDirection: 'INFLOW'
      },
      initialTransaction
    ),
    {
      ledgerTransactionTypeId: 'ltt-transfer',
      counterpartyFundingAccountId: 'acc-reserve',
      fundingAccountDirection: 'INFLOW'
    }
  );
});

test('transfer options exclude self and enforce both card payment directions', () => {
  const account = (
    id: string,
    type: FundingAccountItem['type']
  ): FundingAccountItem => ({
    id,
    type,
    name: id,
    status: 'ACTIVE',
    bootstrapStatus: 'NOT_REQUIRED',
    balanceWon: 0
  });
  const bank = account('bank', 'BANK');
  const cash = account('cash', 'CASH');
  const card = account('card', 'CARD');
  const accounts = [bank, cash, card, account('card-2', 'CARD')];
  const types: LedgerTransactionTypeItem[] = [
    {
      id: 'payment',
      code: '1',
      name: '카드대금',
      isActive: true,
      flowKind: 'TRANSFER',
      postingPolicyKey: 'CARD_PAYMENT'
    },
    {
      id: 'transfer',
      code: '2',
      name: '이체',
      isActive: true,
      flowKind: 'TRANSFER',
      postingPolicyKey: 'TRANSFER_BASIC'
    },
    {
      id: 'inactive',
      code: '3',
      name: '이전 이체',
      isActive: false,
      flowKind: 'TRANSFER',
      postingPolicyKey: 'TRANSFER_BASIC'
    }
  ];
  const options = (accountId: string, ledgerTransactionTypeId = '') =>
    resolveTransferOptions(types, accounts, {
      accountId,
      ledgerTransactionTypeId
    });
  assert.equal(options('bank').type?.id, 'transfer');
  assert.deepEqual(options('bank').primaryAccounts, [bank, cash]);
  assert.deepEqual(options('bank').counterparties, [cash]);
  assert.equal(options('bank').fixedDirection, null);
  assert.deepEqual(options('card', 'transfer').counterparties, []);
  assert.equal(options('bank', 'inactive').type, undefined);
  assert.deepEqual(options('card', 'payment').counterparties, [bank, cash]);
  assert.equal(options('card', 'payment').fixedDirection, 'INFLOW');
  assert.deepEqual(
    options('cash', 'payment').counterparties,
    accounts.slice(2)
  );
  assert.equal(options('cash', 'payment').fixedDirection, 'OUTFLOW');
});

test('transaction edits explicitly clear blank category and memo fields', () => {
  const payload = {
    title: '임차료',
    type: 'EXPENSE' as const,
    amountWon: 10000,
    businessDate: '2026-12-01',
    fundingAccountId: 'bank'
  };
  assert.deepEqual(buildTransactionUpdate(payload), {
    ...payload,
    categoryId: null,
    memo: null
  });
  const filled = { ...payload, categoryId: 'rent', memo: '사무실' };
  assert.deepEqual(buildTransactionUpdate(filled), filled);
});

test('transfer edits explicitly clear either or both missing posting dimensions', () => {
  const payload = {
    title: '예비 통장으로 이체',
    type: 'TRANSFER' as const,
    amountWon: 10000,
    businessDate: '2026-12-01',
    fundingAccountId: 'bank',
    ledgerTransactionTypeId: 'transfer'
  };
  const cleared = {
    ...payload,
    counterpartyFundingAccountId: null,
    fundingAccountDirection: null,
    categoryId: null,
    memo: null
  };
  assert.deepEqual(buildTransactionUpdate(payload), cleared);
  assert.deepEqual(
    buildTransactionUpdate({
      ...payload,
      counterpartyFundingAccountId: 'cash'
    }),
    { ...cleared, counterpartyFundingAccountId: 'cash' }
  );
  assert.deepEqual(
    buildTransactionUpdate({
      ...payload,
      ledgerTransactionTypeId: 'payment',
      fundingAccountDirection: 'OUTFLOW'
    }),
    {
      ...cleared,
      ledgerTransactionTypeId: 'payment',
      fundingAccountDirection: 'OUTFLOW'
    }
  );
});

test('manual transfer remains reviewed until counterparty and direction are complete', () => {
  assert.equal(
    resolveManualCollectedTransactionPostingStatus({ type: 'TRANSFER' }),
    'REVIEWED'
  );
  assert.equal(
    resolveManualCollectedTransactionPostingStatus({
      type: 'TRANSFER',
      counterpartyFundingAccountId: 'acc-reserve',
      fundingAccountDirection: 'OUTFLOW'
    }),
    'READY_TO_POST'
  );
});
