import { validationError } from '../../../../common/application/errors/app-error';
import type { FinancialStatementGenerationContext } from '../ports/financial-statement-generation.port';
import type { FinancialStatementPayload } from '@personal-erp/contracts';
import {
  addMoneyWon,
  subtractMoneyWon,
  sumMoneyWon
} from '@personal-erp/money';
type AccountSubjectKind =
  | 'ASSET'
  | 'LIABILITY'
  | 'EQUITY'
  | 'INCOME'
  | 'EXPENSE';
type FinancialStatementKind =
  | 'STATEMENT_OF_FINANCIAL_POSITION'
  | 'MONTHLY_PROFIT_AND_LOSS'
  | 'CASH_FLOW_SUMMARY'
  | 'NET_WORTH_MOVEMENT';

const STATEMENT_KIND_ORDER: FinancialStatementKind[] = [
  'STATEMENT_OF_FINANCIAL_POSITION',
  'MONTHLY_PROFIT_AND_LOSS',
  'CASH_FLOW_SUMMARY',
  'NET_WORTH_MOVEMENT'
];

export function sortFinancialStatementSnapshots<
  T extends { statementKind: FinancialStatementKind }
>(snapshots: T[]) {
  return [...snapshots].sort(
    (left, right) =>
      STATEMENT_KIND_ORDER.indexOf(left.statementKind) -
      STATEMENT_KIND_ORDER.indexOf(right.statementKind)
  );
}

export function buildStatementPayloads(input: {
  monthLabel: string;
  closingSnapshot: {
    totalAssetAmount: number;
    totalLiabilityAmount: number;
    totalEquityAmount: number;
    periodPnLAmount: number;
  };
  closingLines: Array<{
    balanceAmount: number;
    accountSubject: {
      code: string;
      name: string;
      subjectKind: AccountSubjectKind;
    };
    fundingAccount: {
      name: string;
    } | null;
  }>;
  journalLines: FinancialStatementGenerationContext['journalLines'];
  openingNetWorth: number;
}): Map<FinancialStatementKind, FinancialStatementPayload> {
  const closingSnapshot = input.closingSnapshot;
  const closingLines = input.closingLines;
  const journalLines = input.journalLines;
  const assets = closingLines.filter(
    (line) => line.accountSubject.subjectKind === 'ASSET'
  );
  const liabilities = closingLines.filter(
    (line) => line.accountSubject.subjectKind === 'LIABILITY'
  );
  const equity = closingLines.filter(
    (line) => line.accountSubject.subjectKind === 'EQUITY'
  );
  const incomeLines = closingLines.filter(
    (line) => line.accountSubject.subjectKind === 'INCOME'
  );
  const expenseLines = closingLines.filter(
    (line) => line.accountSubject.subjectKind === 'EXPENSE'
  );
  const incomeStatementItems = aggregateProfitAndLossLines(incomeLines);
  const expenseStatementItems = aggregateProfitAndLossLines(expenseLines);

  // 전표별 현금성 자산 순증감을 먼저 집계한다. 현금성 자산 사이의 이체는
  // 계좌별 변동에만 남기고, 서로 다른 전표의 입금과 출금은 상계하지 않는다.
  const cashFlowByFundingAccount = new Map<
    string,
    { label: string; amountWon: number }
  >();
  const cashFlowByEntry = new Map<string, number>();
  for (const line of journalLines) {
    const account = line.fundingAccount;
    if (
      line.accountSubject.subjectKind !== 'ASSET' ||
      !account ||
      account.type === 'CARD' ||
      line.journalEntry.sourceKind === 'OPENING_BALANCE' ||
      line.journalEntry.sourceKind === 'CARRY_FORWARD'
    ) {
      continue;
    }

    const delta = subtractMoneyWon(line.debitAmount, line.creditAmount);
    const previous = cashFlowByFundingAccount.get(account.id);
    cashFlowByFundingAccount.set(account.id, {
      label: account.name,
      amountWon: addMoneyWon(previous?.amountWon ?? 0, delta)
    });
    cashFlowByEntry.set(
      line.journalEntryId,
      addMoneyWon(cashFlowByEntry.get(line.journalEntryId) ?? 0, delta)
    );
  }

  let operatingCashIn = 0;
  let operatingCashOut = 0;
  for (const amount of cashFlowByEntry.values()) {
    if (amount > 0) operatingCashIn = addMoneyWon(operatingCashIn, amount);
    if (amount < 0)
      operatingCashOut = subtractMoneyWon(operatingCashOut, amount);
  }
  const netCashFlow = subtractMoneyWon(operatingCashIn, operatingCashOut);

  const closingNetWorth = subtractMoneyWon(
    closingSnapshot.totalAssetAmount,
    closingSnapshot.totalLiabilityAmount
  );
  const otherNetWorthChange = sumMoneyWon(
    journalLines
      .filter((line) => line.accountSubject.subjectKind === 'EQUITY')
      .map((line) => subtractMoneyWon(line.creditAmount, line.debitAmount))
  );
  if (
    addMoneyWon(
      addMoneyWon(input.openingNetWorth, closingSnapshot.periodPnLAmount),
      otherNetWorthChange
    ) !== closingNetWorth
  ) {
    throw validationError(
      '기초 순자산에 당기 손익과 자본 전표를 반영한 금액이 기말 순자산과 일치하지 않습니다.'
    );
  }
  const otherNetWorthItems =
    otherNetWorthChange === 0
      ? []
      : [{ label: '기초전표 등 자본 변동', amountWon: otherNetWorthChange }];
  const monthlyIncomeAmount = sumMoneyWon(
    incomeLines.map((line) => line.balanceAmount)
  );
  const monthlyExpenseAmount = sumMoneyWon(
    expenseLines.map((line) => line.balanceAmount)
  );

  return new Map([
    [
      'STATEMENT_OF_FINANCIAL_POSITION',
      {
        summary: [
          {
            label: '자산 합계',
            amountWon: closingSnapshot.totalAssetAmount
          },
          {
            label: '부채 합계',
            amountWon: closingSnapshot.totalLiabilityAmount
          },
          {
            label: '자본 합계',
            amountWon: closingSnapshot.totalEquityAmount
          }
        ],
        sections: [
          {
            title: '자산',
            items: assets.map((line) => ({
              label: buildLineLabel(
                line.accountSubject.name,
                line.fundingAccount?.name
              ),
              amountWon: line.balanceAmount
            }))
          },
          {
            title: '부채',
            items: liabilities.map((line) => ({
              label: buildLineLabel(
                line.accountSubject.name,
                line.fundingAccount?.name
              ),
              amountWon: line.balanceAmount
            }))
          },
          {
            title: '자본',
            items: [
              ...equity.map((line) => ({
                label: buildLineLabel(
                  line.accountSubject.name,
                  line.fundingAccount?.name
                ),
                amountWon: line.balanceAmount
              })),
              {
                label: '당기 손익',
                amountWon: closingSnapshot.periodPnLAmount
              }
            ]
          }
        ],
        notes: [
          `${input.monthLabel} 잠금 기준 ClosingSnapshot을 공식 재무상태표의 근거로 사용합니다.`
        ]
      }
    ],
    [
      'MONTHLY_PROFIT_AND_LOSS',
      {
        summary: [
          {
            label: '월간 수익',
            amountWon: monthlyIncomeAmount
          },
          {
            label: '월간 비용',
            amountWon: monthlyExpenseAmount
          },
          {
            label: '당기 손익',
            amountWon: closingSnapshot.periodPnLAmount
          }
        ],
        sections: [
          {
            title: '수익',
            items: incomeStatementItems
          },
          {
            title: '비용',
            items: expenseStatementItems
          }
        ],
        notes: [
          '월간 손익보고서는 잠금 분개표와 마감 스냅샷 기준 금액을 그대로 사용합니다.'
        ]
      }
    ],
    [
      'CASH_FLOW_SUMMARY',
      {
        summary: [
          { label: '현금 유입', amountWon: operatingCashIn },
          { label: '현금 유출', amountWon: operatingCashOut },
          { label: '순현금흐름', amountWon: netCashFlow }
        ],
        sections: [
          {
            title: '자금수단별 순현금흐름',
            items: [...cashFlowByFundingAccount.values()]
          }
        ],
        notes: [
          '현금과 은행 계좌의 전표별 순증감을 유입·유출로 합산합니다. 기초전표와 이월은 제외하고 내부 이체는 계좌별 변동에만 반영합니다.'
        ]
      }
    ],
    [
      'NET_WORTH_MOVEMENT',
      {
        summary: [
          { label: '기초 순자산', amountWon: input.openingNetWorth },
          {
            label: '당기 손익',
            amountWon: closingSnapshot.periodPnLAmount
          },
          ...otherNetWorthItems,
          { label: '기말 순자산', amountWon: closingNetWorth }
        ],
        sections: [
          {
            title: '순자산 변동',
            items: [
              { label: '기초 순자산', amountWon: input.openingNetWorth },
              {
                label: '당기 손익',
                amountWon: closingSnapshot.periodPnLAmount
              },
              ...otherNetWorthItems,
              {
                label: '기말 순자산',
                amountWon: closingNetWorth
              }
            ]
          }
        ],
        notes: [
          '현재 운영 기간의 OpeningBalanceSnapshot을 기초 순자산 기준으로 사용합니다.'
        ]
      }
    ]
  ]);
}

function aggregateProfitAndLossLines(
  lines: Array<{
    balanceAmount: number;
    accountSubject: {
      code: string;
      name: string;
    };
  }>
) {
  const grouped = new Map<
    string,
    { code: string; label: string; amountWon: number }
  >();

  for (const line of lines) {
    const key = `${line.accountSubject.code}:${line.accountSubject.name}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.amountWon = addMoneyWon(existing.amountWon, line.balanceAmount);
    } else {
      grouped.set(key, {
        code: line.accountSubject.code,
        label: line.accountSubject.name,
        amountWon: line.balanceAmount
      });
    }
  }

  return [...grouped.values()]
    .sort((left, right) => left.code.localeCompare(right.code))
    .map(({ label, amountWon }) => ({ label, amountWon }));
}

function buildLineLabel(
  accountSubjectName: string,
  fundingAccountName: string | null | undefined
) {
  return fundingAccountName
    ? `${accountSubjectName} / ${fundingAccountName}`
    : accountSubjectName;
}
