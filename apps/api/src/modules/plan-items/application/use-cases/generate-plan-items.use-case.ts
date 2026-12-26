import { ApplicationService } from '../../../../common/application/application-service.decorator';
import {
  notFoundError,
  validationError
} from '../../../../common/application/errors/app-error';
import type {
  AuthenticatedUser,
  GeneratePlanItemsRequest,
  GeneratePlanItemsResponse
} from '@personal-erp/contracts';
import { requireCurrentWorkspace } from '../../../../common/auth/required-workspace.util';
import { assertWorkspaceActionAllowed } from '../../../../common/auth/workspace-action.policy';
import {
  buildPlannedDates,
  resolveLedgerTransactionTypeId
} from '../../domain/plan-item-generation.policy';
import {
  PlanItemGenerationPort,
  type LedgerTransactionFlowKindValue
} from '../ports/plan-item-generation.port';
import { PlanItemViewPort } from '../ports/plan-item-view.port';

/**
 * 반복 규칙과 부채 상환 일정을 최신 진행월의 계획 항목으로 펼치는 유스케이스입니다.
 *
 * 계획 항목은 실제 거래가 들어오기 전의 운영 예상치이며, 이후 수집 거래와 매칭되어 전표 확정까지 이어집니다.
 * 그래서 이 파일은 같은 월 중복 생성 방지, 기본 거래유형 선택, 계획 기반 수집 거래의 초기 상태 결정을 함께 다룹니다.
 */
@ApplicationService()
export class GeneratePlanItemsUseCase {
  constructor(
    private readonly planItemGenerationPort: PlanItemGenerationPort,
    private readonly planItemViewPort: PlanItemViewPort
  ) {}

  async execute(
    user: AuthenticatedUser,
    input: GeneratePlanItemsRequest
  ): Promise<GeneratePlanItemsResponse> {
    const workspace = requireCurrentWorkspace(user);
    assertGeneratePermission(workspace.membershipRole);

    const period = await this.planItemGenerationPort.findPeriodByIdInWorkspace(
      workspace.tenantId,
      workspace.ledgerId,
      input.periodId
    );

    if (!period) {
      throw notFoundError('계획 항목을 생성할 운영 기간을 찾을 수 없습니다.');
    }

    if (period.status === 'LOCKED') {
      throw validationError(
        '잠금된 운영 기간에는 새로운 계획 항목을 생성할 수 없습니다.'
      );
    }

    const latestCollectingPeriod =
      await this.planItemGenerationPort.findLatestCollectingPeriodInWorkspace(
        workspace.tenantId,
        workspace.ledgerId
      );

    if (!latestCollectingPeriod || latestCollectingPeriod.id !== period.id) {
      throw validationError(
        `계획 항목은 최신 진행월에서만 생성할 수 있습니다. 현재 선택월은 ${formatYearMonth(period.year, period.month)}이고, 최신 진행월은 ${latestCollectingPeriod ? formatYearMonth(latestCollectingPeriod.year, latestCollectingPeriod.month) : '없음'}입니다.`
      );
    }

    // 계획 생성은 반복 규칙, 기존 계획, 거래유형, 부채 상환 일정을 한 번에 읽어
    // 같은 기간 안에서 중복 없이 계획 항목과 연결 수집 거래를 만들 준비를 한다.
    const [
      recurringRules,
      existingItems,
      transactionTypes,
      liabilityRepaymentSchedules
    ] = await Promise.all([
      this.planItemGenerationPort.listRecurringRulesForPeriod(
        workspace.tenantId,
        workspace.ledgerId,
        period.startDate,
        period.endDate
      ),
      this.planItemGenerationPort.listExistingItemsForPeriod(
        workspace.tenantId,
        workspace.ledgerId,
        period.id
      ),
      this.planItemGenerationPort.listActiveTransactionTypes(
        workspace.tenantId,
        workspace.ledgerId
      ),
      this.planItemGenerationPort.listLiabilityRepaymentSchedulesForPeriod(
        workspace.tenantId,
        workspace.ledgerId,
        period.startDate,
        period.endDate
      )
    ]);

    // 카드 정책은 일반 지출·이체와 흐름이 같아도 자금수단 조건이 다르므로 별도로 선택한다.
    const defaultTypeIdByFlow = new Map<
      LedgerTransactionFlowKindValue,
      string
    >();
    const flowKindByTransactionTypeId = new Map<
      string,
      LedgerTransactionFlowKindValue
    >();
    const postingPolicyByTransactionTypeId = new Map(
      transactionTypes.map((item) => [item.id, item.postingPolicyKey] as const)
    );
    const cardSpendTypeId = transactionTypes.find(
      (type) => type.postingPolicyKey === 'CARD_SPEND'
    )?.id;
    for (const transactionType of transactionTypes) {
      if (
        transactionType.postingPolicyKey !== 'CARD_SPEND' &&
        transactionType.postingPolicyKey !== 'CARD_PAYMENT' &&
        !defaultTypeIdByFlow.has(transactionType.flowKind)
      ) {
        defaultTypeIdByFlow.set(transactionType.flowKind, transactionType.id);
      }
      flowKindByTransactionTypeId.set(
        transactionType.id,
        transactionType.flowKind
      );
    }

    const existingKeys = new Set(
      existingItems
        .filter((item) => item.recurringRuleId)
        .map(
          (item) =>
            `${item.recurringRuleId}:${item.plannedDate.toISOString().slice(0, 10)}`
        )
    );

    // 반복 규칙은 "규칙 ID + 예정일"을 중복 키로 삼는다.
    // 같은 달에 생성 버튼을 여러 번 눌러도 같은 예정 거래가 중복 생성되지 않게 한다.
    const createData: Array<{
      tenantId: string;
      ledgerId: string;
      periodId: string;
      recurringRuleId?: string | null;
      liabilityRepaymentScheduleId?: string | null;
      ledgerTransactionTypeId: string;
      fundingAccountId: string;
      counterpartyFundingAccountId?: string | null;
      fundingAccountDirection?: 'INFLOW' | 'OUTFLOW' | null;
      categoryId?: string;
      title: string;
      plannedAmount: number;
      plannedDate: Date;
      matchedCollectedTransactionStatus: 'READY_TO_POST' | 'REVIEWED';
    }> = [];
    let skippedExistingCount = 0;
    let excludedRuleCount = 0;

    for (const rule of recurringRules) {
      const plannedDates = buildPlannedDates(
        rule,
        period.startDate,
        period.endDate
      );
      if (plannedDates.length === 0) {
        continue;
      }

      // 보험에서 자동 생성한 규칙은 명시적 거래유형이 없어 자금수단으로 지출 유형을 결정한다.
      const ledgerTransactionTypeId =
        !rule.ledgerTransactionType?.isActive &&
        rule.category?.kind === 'EXPENSE' &&
        rule.account.type === 'CARD'
          ? cardSpendTypeId
          : resolveLedgerTransactionTypeId(
              rule.ledgerTransactionType,
              rule.category?.kind ?? null,
              defaultTypeIdByFlow
            );

      if (!ledgerTransactionTypeId) {
        excludedRuleCount += 1;
        continue;
      }

      const flowKind = flowKindByTransactionTypeId.get(ledgerTransactionTypeId);
      if (!flowKind) {
        excludedRuleCount += 1;
        continue;
      }

      for (const plannedDate of plannedDates) {
        const duplicateKey = `${rule.id}:${plannedDate.toISOString().slice(0, 10)}`;
        if (existingKeys.has(duplicateKey)) {
          skippedExistingCount += 1;
          continue;
        }

        existingKeys.add(duplicateKey);
        createData.push({
          tenantId: workspace.tenantId,
          ledgerId: workspace.ledgerId,
          periodId: period.id,
          recurringRuleId: rule.id,
          ledgerTransactionTypeId,
          fundingAccountId: rule.accountId,
          counterpartyFundingAccountId: rule.counterpartyFundingAccountId,
          fundingAccountDirection: rule.fundingAccountDirection,
          categoryId: rule.categoryId ?? undefined,
          title: rule.title,
          plannedAmount: rule.amountWon,
          plannedDate,
          matchedCollectedTransactionStatus:
            resolveAutoCollectedTransactionStatus({
              flowKind,
              postingPolicyKey: postingPolicyByTransactionTypeId.get(
                ledgerTransactionTypeId
              ),
              categoryId: rule.categoryId ?? undefined,
              counterpartyFundingAccountId: rule.counterpartyFundingAccountId,
              fundingAccountDirection: rule.fundingAccountDirection
            })
        });
      }
    }

    const liabilityExpenseTypeId = defaultTypeIdByFlow.get('EXPENSE');
    // 부채 상환 일정은 반복 규칙과 별개의 원천이다.
    // 상환 확정 시 원금/이자 분개가 필요하므로 계획 단계에서 상환 schedule ID를 함께 남긴다.
    for (const repaymentSchedule of liabilityRepaymentSchedules) {
      if (!liabilityExpenseTypeId) {
        excludedRuleCount += 1;
        continue;
      }

      createData.push({
        tenantId: workspace.tenantId,
        ledgerId: workspace.ledgerId,
        periodId: period.id,
        recurringRuleId: null,
        liabilityRepaymentScheduleId: repaymentSchedule.id,
        ledgerTransactionTypeId: liabilityExpenseTypeId,
        fundingAccountId: repaymentSchedule.agreement.defaultFundingAccountId,
        categoryId:
          repaymentSchedule.agreement.interestExpenseCategoryId ??
          repaymentSchedule.agreement.feeExpenseCategoryId ??
          undefined,
        title: [
          repaymentSchedule.agreement.lenderName,
          repaymentSchedule.agreement.productName,
          '상환'
        ]
          .filter(Boolean)
          .join(' '),
        plannedAmount: repaymentSchedule.totalAmount,
        plannedDate: repaymentSchedule.dueDate,
        matchedCollectedTransactionStatus: 'READY_TO_POST'
      });
    }

    const creationResult =
      await this.planItemGenerationPort.createGeneratedPlanItems(createData);
    const createdCount = creationResult.createdCount;
    skippedExistingCount += creationResult.skippedExistingCount;

    const view = await this.planItemViewPort.findViewInWorkspace(
      workspace.tenantId,
      workspace.ledgerId,
      period.id
    );

    if (!view) {
      throw notFoundError('생성된 계획 항목 결과를 다시 불러오지 못했습니다.');
    }

    return {
      ...view,
      generation: {
        createdCount,
        skippedExistingCount,
        excludedRuleCount
      }
    };
  }
}

function formatYearMonth(year: number, month: number) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function assertGeneratePermission(
  membershipRole: ReturnType<typeof requireCurrentWorkspace>['membershipRole']
) {
  return assertWorkspaceActionAllowed(membershipRole, 'plan_item.generate');
}

function resolveAutoCollectedTransactionStatus(input: {
  flowKind: LedgerTransactionFlowKindValue;
  postingPolicyKey?:
    | 'INCOME_BASIC'
    | 'EXPENSE_BASIC'
    | 'TRANSFER_BASIC'
    | 'CARD_SPEND'
    | 'CARD_PAYMENT'
    | 'OPENING_BALANCE'
    | 'CARRY_FORWARD'
    | 'MANUAL_ADJUSTMENT';
  categoryId?: string;
  counterpartyFundingAccountId?: string | null;
  fundingAccountDirection?: 'INFLOW' | 'OUTFLOW' | null;
}) {
  // 전표 확정에 필요한 기준이 이미 충분하면 바로 READY_TO_POST로 보낸다.
  // 카테고리가 필요한 수입/지출인데 비어 있으면 사용자가 검토할 수 있도록 REVIEWED에 둔다.
  if (
    (input.flowKind === 'TRANSFER' &&
      input.postingPolicyKey !== 'TRANSFER_BASIC' &&
      input.postingPolicyKey !== 'CARD_PAYMENT') ||
    input.flowKind === 'OPENING_BALANCE' ||
    input.flowKind === 'CARRY_FORWARD'
  ) {
    return 'READY_TO_POST' as const;
  }

  if (
    input.postingPolicyKey === 'TRANSFER_BASIC' ||
    input.postingPolicyKey === 'CARD_PAYMENT'
  ) {
    return input.counterpartyFundingAccountId?.trim() &&
      input.fundingAccountDirection
      ? ('READY_TO_POST' as const)
      : ('REVIEWED' as const);
  }

  return input.categoryId?.trim()
    ? ('READY_TO_POST' as const)
    : ('REVIEWED' as const);
}
