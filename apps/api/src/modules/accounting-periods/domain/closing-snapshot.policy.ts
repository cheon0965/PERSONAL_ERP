import { addMoneyWon, subtractMoneyWon } from '@personal-erp/money';
import { validationError } from '../../../common/application/errors/app-error';
import { assertAccountingEquationBalanced } from './accounting-equation.policy';

type AccountSubjectKind =
  | 'ASSET'
  | 'LIABILITY'
  | 'EQUITY'
  | 'INCOME'
  | 'EXPENSE';

/**
 * 월마감 스냅샷 라인과 합계를 계산하는 순수 정책 함수 모음입니다.
 *
 * 데이터베이스 저장은 유스케이스가 담당하고, 이 파일은 기초 잔액과 전표 라인을 계정의 정상 잔액 방향에 맞춰
 * 합산하는 책임만 가집니다. 이렇게 분리하면 마감, 재무제표, 이월에서 같은 계산 기준을 재사용할 수 있습니다.
 */
export type AggregatedClosingSnapshotLine = {
  accountSubjectId: string;
  accountSubjectCode: string;
  accountSubjectName: string;
  accountSubjectKind: AccountSubjectKind;
  fundingAccountId: string | null;
  fundingAccountName: string | null;
  balanceAmount: number;
};

type JournalLineForClosingSnapshot = {
  accountSubject: {
    id: string;
    code: string;
    name: string;
    subjectKind: AccountSubjectKind;
  };
  fundingAccount: {
    id: string;
    name: string;
  } | null;
  debitAmount: number;
  creditAmount: number;
};

type OpeningBalanceLineForClosingSnapshot = {
  accountSubject: {
    id: string;
    code: string;
    name: string;
    subjectKind: AccountSubjectKind;
  };
  fundingAccount: {
    id: string;
    name: string;
  } | null;
  balanceAmount: number;
};

export function aggregateClosingSnapshotLines(input: {
  openingBalanceLines?: OpeningBalanceLineForClosingSnapshot[];
  journalLines: JournalLineForClosingSnapshot[];
}): AggregatedClosingSnapshotLine[] {
  const grouped = new Map<string, AggregatedClosingSnapshotLine>();

  // 마감 잔액은 기초 스냅샷을 시작점으로 삼고, 그 위에 기간 중 확정 전표의 증감을 누적한다.
  for (const line of input.openingBalanceLines ?? []) {
    accumulateClosingSnapshotLine(grouped, {
      accountSubject: line.accountSubject,
      fundingAccount: line.fundingAccount,
      balanceAmount: line.balanceAmount
    });
  }

  for (const line of input.journalLines) {
    accumulateClosingSnapshotLine(grouped, {
      accountSubject: line.accountSubject,
      fundingAccount: line.fundingAccount,
      balanceAmount: projectNaturalBalance(
        line.accountSubject.subjectKind,
        line.debitAmount,
        line.creditAmount
      )
    });
  }

  return [...grouped.values()].filter((line) => line.balanceAmount !== 0);
}

function accumulateClosingSnapshotLine(
  grouped: Map<string, AggregatedClosingSnapshotLine>,
  input: {
    accountSubject: OpeningBalanceLineForClosingSnapshot['accountSubject'];
    fundingAccount: OpeningBalanceLineForClosingSnapshot['fundingAccount'];
    balanceAmount: number;
  }
) {
  if (input.balanceAmount === 0) {
    return;
  }

  const key = `${input.accountSubject.id}:${input.fundingAccount?.id ?? 'none'}`;
  const existing = grouped.get(key);

  if (existing) {
    existing.balanceAmount = addMoneyWon(
      existing.balanceAmount,
      input.balanceAmount
    );
    return;
  }

  grouped.set(key, {
    accountSubjectId: input.accountSubject.id,
    accountSubjectCode: input.accountSubject.code,
    accountSubjectName: input.accountSubject.name,
    accountSubjectKind: input.accountSubject.subjectKind,
    fundingAccountId: input.fundingAccount?.id ?? null,
    fundingAccountName: input.fundingAccount?.name ?? null,
    balanceAmount: input.balanceAmount
  });
}

function projectNaturalBalance(
  subjectKind: AccountSubjectKind,
  debitAmount: number,
  creditAmount: number
) {
  // 계정의 정상 잔액 방향을 반영한다. 부채/자본/수익은 대변 증가,
  // 자산/비용은 차변 증가이므로 같은 전표 라인도 계정 종류에 따라 부호가 달라진다.
  switch (subjectKind) {
    case 'LIABILITY':
    case 'EQUITY':
    case 'INCOME':
      return subtractMoneyWon(creditAmount, debitAmount);
    case 'ASSET':
    case 'EXPENSE':
    default:
      return subtractMoneyWon(debitAmount, creditAmount);
  }
}

export function summarizeClosingSnapshot(
  lines: Array<
    Pick<AggregatedClosingSnapshotLine, 'accountSubjectKind' | 'balanceAmount'>
  >
) {
  let totalAssetAmount = 0;
  let totalLiabilityAmount = 0;
  let totalEquityBaseAmount = 0;
  let totalIncomeAmount = 0;
  let totalExpenseAmount = 0;

  for (const line of lines) {
    switch (line.accountSubjectKind) {
      case 'ASSET':
        totalAssetAmount = addMoneyWon(totalAssetAmount, line.balanceAmount);
        break;
      case 'LIABILITY':
        totalLiabilityAmount = addMoneyWon(
          totalLiabilityAmount,
          line.balanceAmount
        );
        break;
      case 'EQUITY':
        totalEquityBaseAmount = addMoneyWon(
          totalEquityBaseAmount,
          line.balanceAmount
        );
        break;
      case 'INCOME':
        totalIncomeAmount = addMoneyWon(totalIncomeAmount, line.balanceAmount);
        break;
      case 'EXPENSE':
        totalExpenseAmount = addMoneyWon(
          totalExpenseAmount,
          line.balanceAmount
        );
        break;
      default:
        break;
    }
  }

  // 기간 손익은 수익 - 비용으로 계산하고, 자본 합계에는 기존 자본 잔액과 당기 손익을 함께 반영한다.
  const periodPnLAmount = subtractMoneyWon(
    totalIncomeAmount,
    totalExpenseAmount
  );
  const totalEquityAmount = addMoneyWon(totalEquityBaseAmount, periodPnLAmount);

  return {
    totalAssetAmount,
    totalLiabilityAmount,
    totalEquityAmount,
    periodPnLAmount
  };
}

export function assertClosingSnapshotIntegrity(input: {
  snapshot: {
    totalAssetAmount: number;
    totalLiabilityAmount: number;
    totalEquityAmount: number;
    periodPnLAmount: number;
  };
  lines: Array<{
    accountSubjectKind: AccountSubjectKind;
    balanceAmount: number;
  }>;
}) {
  const recalculated = summarizeClosingSnapshot(input.lines);
  const totalFields = [
    'totalAssetAmount',
    'totalLiabilityAmount',
    'totalEquityAmount',
    'periodPnLAmount'
  ] as const;

  for (const field of totalFields) {
    if (input.snapshot[field] !== recalculated[field]) {
      throw validationError(
        `마감 스냅샷 라인 합계와 ${field} 값이 일치하지 않습니다.`
      );
    }
  }

  assertAccountingEquationBalanced(
    input.snapshot,
    '마감 스냅샷의 회계등식(자산=부채+자본)이 성립하지 않습니다.'
  );
}

export function assertPostedJournalEntriesBalanced(
  entries: Array<{
    entryNumber: string;
    debitAmount: number;
    creditAmount: number;
  }>
) {
  for (const entry of entries) {
    if (entry.debitAmount !== entry.creditAmount) {
      throw validationError(
        `확정 전표 ${entry.entryNumber}의 차변과 대변 합계가 일치하지 않습니다.`
      );
    }
  }
}

/** 이월 생성과 다음 달 마감 검증에 동일한 손익 대체 기준을 적용한다. */
export function buildCarryForwardLines(input: {
  closingLines: Array<{
    accountSubjectId: string;
    accountSubject: { code: string; subjectKind: AccountSubjectKind };
    fundingAccountId: string | null;
    balanceAmount: number;
  }>;
  periodPnLAmount: number;
  netAssetsAccountSubjectId?: string;
}) {
  const lines = input.closingLines.flatMap((line) => {
    const kind = line.accountSubject.subjectKind;
    if (kind === 'INCOME' || kind === 'EXPENSE') return [];
    return [
      {
        accountSubjectId: line.accountSubjectId,
        accountSubjectKind: kind,
        accountSubjectCode: line.accountSubject.code,
        fundingAccountId: line.fundingAccountId,
        balanceAmount: line.balanceAmount
      }
    ];
  });
  if (input.periodPnLAmount === 0) return lines;
  const netAssets = lines.find(
    (line) =>
      line.accountSubjectCode === '3100' &&
      line.accountSubjectKind === 'EQUITY' &&
      line.fundingAccountId === null
  );
  if (netAssets) {
    netAssets.balanceAmount = addMoneyWon(
      netAssets.balanceAmount,
      input.periodPnLAmount
    );
    return lines.filter((line) => line.balanceAmount !== 0);
  }
  if (!input.netAssetsAccountSubjectId) {
    throw validationError(
      '당기손익 이월에 필요한 3100 순자산 계정과목을 찾을 수 없습니다.'
    );
  }
  lines.push({
    accountSubjectId: input.netAssetsAccountSubjectId,
    accountSubjectKind: 'EQUITY',
    accountSubjectCode: '3100',
    fundingAccountId: null,
    balanceAmount: input.periodPnLAmount
  });
  return lines;
}

type SnapshotBalance = Pick<
  AggregatedClosingSnapshotLine,
  'accountSubjectId' | 'fundingAccountId' | 'balanceAmount'
>;

export function assertCarryForwardBalances(
  expected: SnapshotBalance[],
  actual: SnapshotBalance[]
) {
  const key = (line: SnapshotBalance) =>
    JSON.stringify([line.accountSubjectId, line.fundingAccountId]);
  const balances = new Map(
    expected.map((line) => [key(line), line.balanceAmount])
  );
  const consistent =
    expected.length === actual.length &&
    balances.size === expected.length &&
    actual.every(
      (line) =>
        balances.get(key(line)) === line.balanceAmount &&
        balances.delete(key(line))
    );
  if (!consistent) {
    throw validationError(
      '기초 잔액의 계정과목별·자금수단별 잔액이 전월 마감 이월액과 일치하지 않습니다.'
    );
  }
}
