'use client';

import type {
  CollectedTransactionDetailItem,
  CreateCollectedTransactionRequest,
  FundingAccountItem,
  LedgerTransactionTypeItem,
  UpdateCollectedTransactionRequest
} from '@personal-erp/contracts';
import type { TransactionFormInput } from './transaction-form.schema';

type PostingDimensionRequest = Pick<
  CreateCollectedTransactionRequest,
  | 'ledgerTransactionTypeId'
  | 'counterpartyFundingAccountId'
  | 'fundingAccountDirection'
>;

export function mapDetailToFormInput(
  transaction: CollectedTransactionDetailItem
): TransactionFormInput {
  return {
    title: transaction.title,
    amountWon: transaction.amountWon,
    businessDate: transaction.businessDate,
    type: transaction.type,
    ledgerTransactionTypeId: transaction.ledgerTransactionTypeId ?? '',
    accountId: transaction.fundingAccountId,
    counterpartyFundingAccountId:
      transaction.counterpartyFundingAccountId ?? '',
    fundingAccountDirection: transaction.fundingAccountDirection ?? '',
    categoryId: transaction.categoryId ?? '',
    memo: transaction.memo ?? ''
  };
}

export function buildPostingDimensionPayload(
  values: Pick<
    TransactionFormInput,
    | 'type'
    | 'accountId'
    | 'ledgerTransactionTypeId'
    | 'counterpartyFundingAccountId'
    | 'fundingAccountDirection'
  >,
  initialTransaction: Pick<
    CollectedTransactionDetailItem,
    'type' | 'fundingAccountId'
  > | null
): PostingDimensionRequest {
  if (
    values.type !== 'TRANSFER' &&
    (!initialTransaction ||
      values.type !== initialTransaction.type ||
      values.accountId !== initialTransaction.fundingAccountId)
  ) {
    return {};
  }

  return {
    ...(values.ledgerTransactionTypeId
      ? { ledgerTransactionTypeId: values.ledgerTransactionTypeId }
      : {}),
    ...(values.type === 'TRANSFER' && values.counterpartyFundingAccountId
      ? { counterpartyFundingAccountId: values.counterpartyFundingAccountId }
      : {}),
    ...(values.fundingAccountDirection
      ? { fundingAccountDirection: values.fundingAccountDirection }
      : {})
  };
}

export function buildTransactionUpdate(
  payload: CreateCollectedTransactionRequest
): UpdateCollectedTransactionRequest {
  return {
    ...payload,
    ...(payload.type === 'TRANSFER'
      ? {
          counterpartyFundingAccountId:
            payload.counterpartyFundingAccountId ?? null,
          fundingAccountDirection: payload.fundingAccountDirection ?? null
        }
      : {}),
    categoryId: payload.categoryId ?? null,
    memo: payload.memo ?? null
  };
}

export function resolveTransferOptions(
  transactionTypes: LedgerTransactionTypeItem[],
  accounts: FundingAccountItem[],
  values: Pick<TransactionFormInput, 'ledgerTransactionTypeId' | 'accountId'>
) {
  const types = transactionTypes.filter(
    (item) =>
      item.isActive &&
      item.flowKind === 'TRANSFER' &&
      (item.postingPolicyKey === 'TRANSFER_BASIC' ||
        item.postingPolicyKey === 'CARD_PAYMENT')
  );
  const primary = accounts.find((account) => account.id === values.accountId);
  const type = values.ledgerTransactionTypeId
    ? types.find((item) => item.id === values.ledgerTransactionTypeId)
    : (types.find(
        (item) =>
          item.postingPolicyKey ===
          (primary?.type === 'CARD' ? 'CARD_PAYMENT' : 'TRANSFER_BASIC')
      ) ?? types[0]);
  const isCardPayment = type?.postingPolicyKey === 'CARD_PAYMENT';
  const primaryAccounts = accounts.filter(
    (account) => isCardPayment || account.type !== 'CARD'
  );
  const counterparties = accounts.filter(
    (account) =>
      primary &&
      type &&
      account.id !== primary.id &&
      (isCardPayment
        ? (primary.type === 'CARD') !== (account.type === 'CARD')
        : primary.type !== 'CARD' && account.type !== 'CARD')
  );
  const fixedDirection =
    isCardPayment && primary
      ? primary.type === 'CARD'
        ? ('INFLOW' as const)
        : ('OUTFLOW' as const)
      : null;

  return { types, type, primaryAccounts, counterparties, fixedDirection };
}

export function readFundingAccountOptionLabel(
  fundingAccount: FundingAccountItem
) {
  switch (fundingAccount.status) {
    case 'INACTIVE':
      return `${fundingAccount.name} (비활성)`;
    case 'CLOSED':
      return `${fundingAccount.name} (종료)`;
    default:
      return fundingAccount.name;
  }
}
