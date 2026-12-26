import type {
  AccountSubjectItem,
  CategoryItem,
  FundingAccountItem,
  LedgerTransactionTypeItem,
  ReferenceDataReadinessCheckItem,
  ReferenceDataReadinessSummary,
  TenantMembershipRole
} from '@personal-erp/contracts';

export const mockFundingAccounts: FundingAccountItem[] = [
  {
    id: 'acc-1',
    name: '사업 운영 통장',
    type: 'BANK',
    balanceWon: 2_450_000,
    status: 'ACTIVE',
    bootstrapStatus: 'NOT_REQUIRED'
  },
  {
    id: 'acc-2',
    name: '비용 예비 통장',
    type: 'BANK',
    balanceWon: 430_000,
    status: 'ACTIVE',
    bootstrapStatus: 'NOT_REQUIRED'
  },
  {
    id: 'acc-3',
    name: '사업용 카드',
    type: 'CARD',
    balanceWon: 300_000,
    status: 'ACTIVE',
    bootstrapStatus: 'COMPLETED'
  },
  {
    id: 'acc-4',
    name: '이전 운영 현금 계정',
    type: 'CASH',
    balanceWon: 0,
    status: 'INACTIVE',
    bootstrapStatus: 'NOT_REQUIRED'
  },
  {
    id: 'acc-5',
    name: '종료된 정산 카드',
    type: 'CARD',
    balanceWon: 0,
    status: 'CLOSED',
    bootstrapStatus: 'COMPLETED'
  }
];

export const mockCategories: CategoryItem[] = [
  {
    id: 'cat-1',
    name: '매출 입금',
    kind: 'INCOME',
    defaultAccountSubjectId: 'as-4110',
    isActive: true
  },
  {
    id: 'cat-2',
    name: '원재료비',
    kind: 'EXPENSE',
    defaultAccountSubjectId: 'as-5110',
    isActive: true
  },
  {
    id: 'cat-3',
    name: '보험료',
    kind: 'EXPENSE',
    defaultAccountSubjectId: 'as-5150',
    isActive: true
  },
  {
    id: 'cat-4',
    name: '유류비',
    kind: 'EXPENSE',
    defaultAccountSubjectId: 'as-5160',
    isActive: true
  },
  {
    id: 'cat-5',
    name: '차량 정비비',
    kind: 'EXPENSE',
    defaultAccountSubjectId: 'as-5160',
    isActive: true
  },
  {
    id: 'cat-6',
    name: '통신·POS 비용',
    kind: 'EXPENSE',
    defaultAccountSubjectId: 'as-5170',
    isActive: true
  },
  {
    id: 'cat-7',
    name: '포장재/소모품',
    kind: 'EXPENSE',
    defaultAccountSubjectId: 'as-5180',
    isActive: true
  },
  {
    id: 'cat-8',
    name: '임차료',
    kind: 'EXPENSE',
    defaultAccountSubjectId: 'as-5130',
    isActive: true
  },
  {
    id: 'cat-9',
    name: '배송비',
    kind: 'EXPENSE',
    defaultAccountSubjectId: 'as-5200',
    isActive: true
  },
  {
    id: 'cat-10',
    name: '광고·판촉비',
    kind: 'EXPENSE',
    defaultAccountSubjectId: 'as-5190',
    isActive: true
  },
  {
    id: 'cat-11',
    name: '업무 도구 구독료',
    kind: 'EXPENSE',
    defaultAccountSubjectId: 'as-5140',
    isActive: true
  },
  {
    id: 'cat-12',
    name: '대출 이자/금융비용',
    kind: 'EXPENSE',
    defaultAccountSubjectId: 'as-5210',
    isActive: true
  }
];

export const mockAccountSubjects: AccountSubjectItem[] = [
  {
    id: 'as-1010',
    code: '1010',
    name: '현금및예금',
    statementType: 'BALANCE_SHEET',
    normalSide: 'DEBIT',
    subjectKind: 'ASSET',
    isSystem: true,
    isActive: true
  },
  {
    id: 'as-2100',
    code: '2100',
    name: '카드미지급금',
    statementType: 'BALANCE_SHEET',
    normalSide: 'CREDIT',
    subjectKind: 'LIABILITY',
    isSystem: true,
    isActive: true
  },
  {
    id: 'as-2200',
    code: '2200',
    name: '차입금',
    statementType: 'BALANCE_SHEET',
    normalSide: 'CREDIT',
    subjectKind: 'LIABILITY',
    isSystem: true,
    isActive: true
  },
  {
    id: 'as-3100',
    code: '3100',
    name: '순자산',
    statementType: 'BALANCE_SHEET',
    normalSide: 'CREDIT',
    subjectKind: 'EQUITY',
    isSystem: true,
    isActive: true
  },
  {
    id: 'as-4100',
    code: '4100',
    name: '운영수익',
    statementType: 'PROFIT_AND_LOSS',
    normalSide: 'CREDIT',
    subjectKind: 'INCOME',
    isSystem: true,
    isActive: true
  },
  {
    id: 'as-4110',
    code: '4110',
    name: '매출수익',
    statementType: 'PROFIT_AND_LOSS',
    normalSide: 'CREDIT',
    subjectKind: 'INCOME',
    isSystem: true,
    isActive: true
  },
  {
    id: 'as-4190',
    code: '4190',
    name: '기타운영수익',
    statementType: 'PROFIT_AND_LOSS',
    normalSide: 'CREDIT',
    subjectKind: 'INCOME',
    isSystem: true,
    isActive: true
  },
  {
    id: 'as-5100',
    code: '5100',
    name: '운영비용',
    statementType: 'PROFIT_AND_LOSS',
    normalSide: 'DEBIT',
    subjectKind: 'EXPENSE',
    isSystem: true,
    isActive: true
  },
  ...(
    [
      ['5110', '원재료비'],
      ['5120', '인건비'],
      ['5130', '임차료'],
      ['5140', '지급수수료'],
      ['5150', '보험료'],
      ['5160', '차량유지비'],
      ['5170', '통신비'],
      ['5180', '소모품비'],
      ['5190', '광고선전비'],
      ['5200', '운반비'],
      ['5210', '이자비용'],
      ['5220', '세금과공과']
    ] as const
  ).map(
    ([code, name]): AccountSubjectItem => ({
      id: `as-${code}`,
      code,
      name,
      statementType: 'PROFIT_AND_LOSS',
      normalSide: 'DEBIT',
      subjectKind: 'EXPENSE',
      isSystem: true,
      isActive: true
    })
  )
];

export const mockLedgerTransactionTypes: LedgerTransactionTypeItem[] = [
  {
    id: 'ltt-income-basic',
    code: 'INCOME_BASIC',
    name: '기본 수입',
    flowKind: 'INCOME',
    postingPolicyKey: 'INCOME_BASIC',
    isActive: true
  },
  {
    id: 'ltt-expense-basic',
    code: 'EXPENSE_BASIC',
    name: '기본 지출',
    flowKind: 'EXPENSE',
    postingPolicyKey: 'EXPENSE_BASIC',
    isActive: true
  },
  {
    id: 'ltt-transfer-basic',
    code: 'TRANSFER_BASIC',
    name: '기본 이체',
    flowKind: 'TRANSFER',
    postingPolicyKey: 'TRANSFER_BASIC',
    isActive: true
  },
  {
    id: 'ltt-card-payment',
    code: 'CARD_PAYMENT',
    name: '카드대금 결제',
    flowKind: 'TRANSFER',
    postingPolicyKey: 'CARD_PAYMENT',
    isActive: true
  },
  {
    id: 'ltt-manual-adjustment',
    code: 'MANUAL_ADJUSTMENT',
    name: '수동 조정',
    flowKind: 'ADJUSTMENT',
    postingPolicyKey: 'MANUAL_ADJUSTMENT',
    isActive: true
  }
];

export const mockReferenceDataReadiness = buildMockReferenceDataReadiness({
  currentRole: 'OWNER',
  fundingAccounts: mockFundingAccounts,
  categories: mockCategories,
  accountSubjects: mockAccountSubjects,
  ledgerTransactionTypes: mockLedgerTransactionTypes
});

function buildMockReferenceDataReadiness(input: {
  currentRole: TenantMembershipRole;
  fundingAccounts: FundingAccountItem[];
  categories: CategoryItem[];
  accountSubjects: AccountSubjectItem[];
  ledgerTransactionTypes: LedgerTransactionTypeItem[];
}): ReferenceDataReadinessSummary {
  const activeFundingAccountCount = input.fundingAccounts.filter(
    (fundingAccount) => fundingAccount.status === 'ACTIVE'
  ).length;
  const incomeCategoryCount = input.categories.filter(
    (category) => category.kind === 'INCOME' && category.isActive
  ).length;
  const expenseCategoryCount = input.categories.filter(
    (category) => category.kind === 'EXPENSE' && category.isActive
  ).length;
  const checks: ReferenceDataReadinessCheckItem[] = [
    buildMockUserManagedCheck({
      key: 'funding-accounts',
      label: '자금수단',
      count: activeFundingAccountCount,
      description:
        '수집 거래, 반복 규칙, 업로드 행 등록에서 실제 자금 흐름 계정으로 선택하는 기준 목록입니다.',
      operatingImpact:
        '없으면 수집 거래 등록과 업로드 행 등록에서 자금수단을 고를 수 없습니다.',
      currentRole: input.currentRole,
      inProductEditEnabled: true
    }),
    buildMockUserManagedCheck({
      key: 'income-categories',
      label: '수입 카테고리',
      count: incomeCategoryCount,
      description:
        '수입 거래를 계획 항목, 수집 거래, 업로드 자동 판정에서 분류할 때 쓰는 기준 목록입니다.',
      operatingImpact:
        '없으면 수입 흐름을 계획/수집 단계에서 안정적으로 분류하기 어렵습니다.',
      currentRole: input.currentRole,
      inProductEditEnabled: true
    }),
    buildMockUserManagedCheck({
      key: 'expense-categories',
      label: '지출 카테고리',
      count: expenseCategoryCount,
      description:
        '지출 거래를 계획 항목, 수집 거래, 업로드 자동 판정에서 분류할 때 쓰는 기준 목록입니다.',
      operatingImpact:
        '없으면 지출 흐름을 계획/수집 단계에서 안정적으로 분류하기 어렵습니다.',
      currentRole: input.currentRole,
      inProductEditEnabled: true
    }),
    buildMockSystemManagedCheck({
      key: 'account-subjects',
      label: '계정과목',
      count: input.accountSubjects.length,
      description:
        '전표 라인, 월 마감, 재무제표 계산에 공통으로 쓰이는 공식 계정과목 목록입니다.',
      operatingImpact:
        '없으면 전표 확정과 마감 계산이 일관되게 이어질 수 없습니다.'
    }),
    buildMockSystemManagedCheck({
      key: 'ledger-transaction-types',
      label: '거래유형',
      count: input.ledgerTransactionTypes.length,
      description:
        '계획 항목과 수집 거래를 내부 전표 정책에 연결하는 공식 거래유형 목록입니다.',
      operatingImpact:
        '없으면 계획/수집 거래를 전표 정책에 안정적으로 연결할 수 없습니다.'
    })
  ];
  const missingRequirements = checks
    .filter((check) => !check.ready)
    .map((check) => check.label);
  const allChecksReady = missingRequirements.length === 0;

  return {
    status: allChecksReady ? 'READY' : 'ACTION_REQUIRED',
    currentRole: input.currentRole,
    isReadyForMonthlyOperation: allChecksReady,
    isReadyForTransactionEntry: allChecksReady,
    isReadyForImportCollection: allChecksReady,
    isReadyForRecurringRuleSetup: allChecksReady,
    missingRequirements,
    checks
  };
}

function buildMockUserManagedCheck(input: {
  key: ReferenceDataReadinessCheckItem['key'];
  label: string;
  count: number;
  description: string;
  operatingImpact: string;
  currentRole: TenantMembershipRole;
  inProductEditEnabled: boolean;
}): ReferenceDataReadinessCheckItem {
  const currentRoleOwnsPreparation =
    input.currentRole === 'OWNER' || input.currentRole === 'MANAGER';

  return {
    key: input.key,
    label: input.label,
    description: input.description,
    ready: input.count >= 1,
    count: input.count,
    minimumRequiredCount: 1,
    ownershipScope: 'USER_MANAGED',
    responsibleRoles: ['OWNER', 'MANAGER'],
    inProductEditEnabled: input.inProductEditEnabled,
    operatingImpact: input.operatingImpact,
    managementNote: readUserManagedManagementNote({
      currentRoleOwnsPreparation,
      inProductEditEnabled: input.inProductEditEnabled
    })
  };
}

function buildMockSystemManagedCheck(input: {
  key: ReferenceDataReadinessCheckItem['key'];
  label: string;
  count: number;
  description: string;
  operatingImpact: string;
}): ReferenceDataReadinessCheckItem {
  return {
    key: input.key,
    label: input.label,
    description: input.description,
    ready: input.count >= 1,
    count: input.count,
    minimumRequiredCount: 1,
    ownershipScope: 'SYSTEM_MANAGED',
    responsibleRoles: [],
    inProductEditEnabled: false,
    operatingImpact: input.operatingImpact,
    managementNote:
      '초기 범위에서는 system-managed/seed-managed 데이터로 유지합니다. 운영자는 직접 편집하지 않고 존재 여부와 활성 상태만 확인합니다.'
  };
}

function readUserManagedManagementNote(input: {
  currentRoleOwnsPreparation: boolean;
  inProductEditEnabled: boolean;
}) {
  if (input.inProductEditEnabled) {
    return input.currentRoleOwnsPreparation
      ? '사용자 관리 데이터이며, 현재 제품에서는 직접 생성/이름 수정/활성 상태 관리를 지원합니다.'
      : '사용자 관리 데이터이며, 소유자 또는 관리자가 앱 안에서 직접 생성/이름 수정/활성 상태 관리를 수행할 수 있습니다.';
  }

  return input.currentRoleOwnsPreparation
    ? '사용자 관리 데이터이지만, 앱에서 직접 생성하거나 수정하는 화면은 제공하지 않습니다. 준비 상태를 확인하고 운영 준비 절차에 따라 추가/정비 범위를 진행해야 합니다.'
    : '사용자 관리 데이터이며, 소유자 또는 관리자가 준비 상태를 책임집니다. 앱에서 직접 생성하거나 수정하는 화면은 제공하지 않습니다.';
}
