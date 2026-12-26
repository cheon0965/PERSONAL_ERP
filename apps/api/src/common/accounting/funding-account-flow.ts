import { subtractMoneyWon } from '@personal-erp/money';
import type {
  AccountType,
  FundingAccountDirection,
  LedgerTransactionFlowKind
} from '@prisma/client';
import {
  fromPrismaMoneyWon,
  type PrismaMoneyLike
} from '../money/prisma-money';

export type FundingFlow = {
  fundingAccountId: string;
  flowKind: LedgerTransactionFlowKind;
  direction: FundingAccountDirection | null;
  amountWon: number;
};

// 미확정 이체는 양쪽 계좌와 방향이 정해진 경우에만 잔액에 반영한다.
// 미완성 거래도 목록과 검토 건수에는 남긴다.
export function projectCollectedFundingFlows(transaction: {
  fundingAccountId: string;
  counterpartyFundingAccountId: string | null;
  fundingAccountDirection: FundingAccountDirection | null;
  amount: PrismaMoneyLike;
  ledgerTransactionType: { flowKind: LedgerTransactionFlowKind };
}): FundingFlow[] {
  const {
    fundingAccountId,
    counterpartyFundingAccountId,
    fundingAccountDirection
  } = transaction;
  const { flowKind } = transaction.ledgerTransactionType;
  const amountWon = fromPrismaMoneyWon(transaction.amount);

  if (flowKind === 'TRANSFER') {
    if (
      !counterpartyFundingAccountId ||
      counterpartyFundingAccountId === fundingAccountId ||
      !fundingAccountDirection
    ) {
      return [{ fundingAccountId, flowKind, direction: null, amountWon }];
    }
    return [
      {
        fundingAccountId,
        flowKind,
        direction: fundingAccountDirection,
        amountWon
      },
      {
        fundingAccountId: counterpartyFundingAccountId,
        flowKind,
        direction: fundingAccountDirection === 'INFLOW' ? 'OUTFLOW' : 'INFLOW',
        amountWon
      }
    ];
  }

  const direction =
    flowKind === 'INCOME'
      ? 'INFLOW'
      : flowKind === 'EXPENSE'
        ? 'OUTFLOW'
        : (fundingAccountDirection ?? null);
  return [{ fundingAccountId, flowKind, direction, amountWon }];
}

// 카드 잔액은 미지급금이므로 사용 시 늘고 상환 시 줄어든다.
export function fundingBalanceChange(type: AccountType, netFlowWon: number) {
  return type === 'CARD' ? subtractMoneyWon(0, netFlowWon) : netFlowWon;
}
