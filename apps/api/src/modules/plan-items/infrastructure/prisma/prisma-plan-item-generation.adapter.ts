import { Injectable } from '@nestjs/common';
import {
  AccountingPeriodStatus,
  LiabilityAgreementStatus,
  LiabilityRepaymentScheduleStatus,
  Prisma,
  PlanItemStatus
} from '@prisma/client';
import { PrismaService } from '../../../../common/prisma/prisma.service';
import { fromPrismaMoneyWon } from '../../../../common/money/prisma-money';
import { lockCollectingPeriod } from '../../../accounting-periods/public';
import { linkRepaymentPlan } from '../../../liabilities/public';
import type {
  GeneratedPlanItemDraft,
  PlanItemGenerationPort
} from '../../application/ports/plan-item-generation.port';

@Injectable()
export class PrismaPlanItemGenerationAdapter implements PlanItemGenerationPort {
  constructor(private readonly prisma: PrismaService) {}

  private readonly periodSelect = {
    id: true,
    tenantId: true,
    ledgerId: true,
    year: true,
    month: true,
    startDate: true,
    endDate: true,
    status: true
  } as const;

  findPeriodByIdInWorkspace(
    tenantId: string,
    ledgerId: string,
    periodId: string
  ) {
    return this.prisma.accountingPeriod.findFirst({
      where: {
        id: periodId,
        tenantId,
        ledgerId
      },
      select: this.periodSelect
    });
  }

  findLatestCollectingPeriodInWorkspace(tenantId: string, ledgerId: string) {
    return this.prisma.accountingPeriod.findFirst({
      where: {
        tenantId,
        ledgerId,
        status: {
          in: [
            AccountingPeriodStatus.OPEN,
            AccountingPeriodStatus.IN_REVIEW,
            AccountingPeriodStatus.CLOSING
          ]
        }
      },
      select: this.periodSelect,
      orderBy: [{ year: 'desc' }, { month: 'desc' }]
    });
  }

  async listRecurringRulesForPeriod(
    tenantId: string,
    ledgerId: string,
    periodStartDate: Date,
    periodEndDate: Date
  ) {
    const records = await this.prisma.recurringRule.findMany({
      where: {
        tenantId,
        ledgerId,
        isActive: true,
        startDate: {
          lt: periodEndDate
        },
        OR: [{ endDate: null }, { endDate: { gte: periodStartDate } }]
      },
      include: {
        account: { select: { type: true } },
        category: {
          select: {
            kind: true
          }
        },
        ledgerTransactionType: {
          select: {
            id: true,
            flowKind: true,
            postingPolicyKey: true,
            isActive: true
          }
        }
      },
      orderBy: [{ nextRunDate: 'asc' }, { createdAt: 'asc' }]
    });
    return records.map((record) => ({
      ...record,
      amountWon: fromPrismaMoneyWon(record.amountWon)
    }));
  }

  listExistingItemsForPeriod(
    tenantId: string,
    ledgerId: string,
    periodId: string
  ) {
    return this.prisma.planItem.findMany({
      where: {
        tenantId,
        ledgerId,
        periodId
      },
      select: {
        recurringRuleId: true,
        plannedDate: true
      }
    });
  }

  listActiveTransactionTypes(tenantId: string, ledgerId: string) {
    return this.prisma.ledgerTransactionType.findMany({
      where: {
        tenantId,
        ledgerId,
        isActive: true
      },
      select: {
        id: true,
        flowKind: true,
        postingPolicyKey: true
      },
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }]
    });
  }

  async listLiabilityRepaymentSchedulesForPeriod(
    tenantId: string,
    ledgerId: string,
    periodStartDate: Date,
    periodEndDate: Date
  ) {
    const records = await this.prisma.liabilityRepaymentSchedule.findMany({
      where: {
        tenantId,
        ledgerId,
        dueDate: {
          gte: periodStartDate,
          lt: periodEndDate
        },
        linkedPlanItemId: null,
        status: {
          in: [
            LiabilityRepaymentScheduleStatus.SCHEDULED,
            LiabilityRepaymentScheduleStatus.PLANNED,
            LiabilityRepaymentScheduleStatus.MATCHED
          ]
        },
        agreement: {
          status: LiabilityAgreementStatus.ACTIVE
        }
      },
      select: {
        id: true,
        liabilityAgreementId: true,
        dueDate: true,
        totalAmount: true,
        agreement: {
          select: {
            lenderName: true,
            productName: true,
            defaultFundingAccountId: true,
            interestExpenseCategoryId: true,
            feeExpenseCategoryId: true
          }
        }
      },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }]
    });
    return records.map((record) => ({
      ...record,
      totalAmount: fromPrismaMoneyWon(record.totalAmount)
    }));
  }

  async createGeneratedPlanItems(items: GeneratedPlanItemDraft[]) {
    let createdCount = 0;
    let skippedExistingCount = 0;

    if (items.length === 0) {
      return { createdCount, skippedExistingCount };
    }

    await this.prisma.$transaction(async (tx) => {
      // 같은 기간의 항목은 한 번만 잠그며, 마감과 경합하면 쓰기 전에 중단한다.
      const periods = new Map(items.map((item) => [item.periodId, item]));
      for (const scope of periods.values()) {
        await lockCollectingPeriod(tx, scope);
      }
      for (const item of items) {
        try {
          const createdPlanItem = await tx.planItem.create({
            data: {
              tenantId: item.tenantId,
              ledgerId: item.ledgerId,
              periodId: item.periodId,
              recurringRuleId: item.recurringRuleId ?? null,
              ledgerTransactionTypeId: item.ledgerTransactionTypeId,
              fundingAccountId: item.fundingAccountId,
              counterpartyFundingAccountId:
                item.counterpartyFundingAccountId ?? null,
              fundingAccountDirection: item.fundingAccountDirection ?? null,
              categoryId: item.categoryId,
              title: item.title,
              plannedAmount: item.plannedAmount,
              plannedDate: item.plannedDate,
              status: PlanItemStatus.MATCHED,
              matchedCollectedTransaction: {
                create: {
                  tenantId: item.tenantId,
                  ledgerId: item.ledgerId,
                  periodId: item.periodId,
                  ledgerTransactionTypeId: item.ledgerTransactionTypeId,
                  fundingAccountId: item.fundingAccountId,
                  counterpartyFundingAccountId:
                    item.counterpartyFundingAccountId ?? null,
                  fundingAccountDirection: item.fundingAccountDirection ?? null,
                  categoryId: item.categoryId,
                  title: item.title,
                  occurredOn: item.plannedDate,
                  amount: item.plannedAmount,
                  status: item.matchedCollectedTransactionStatus
                }
              }
            },
            select: {
              id: true
            }
          });
          if (item.liabilityRepaymentScheduleId) {
            await linkRepaymentPlan(tx, {
              tenantId: item.tenantId,
              ledgerId: item.ledgerId,
              repaymentId: item.liabilityRepaymentScheduleId,
              planItemId: createdPlanItem.id,
              dueDate: item.plannedDate,
              amount: item.plannedAmount,
              fundingAccountId: item.fundingAccountId
            });
          }
          createdCount += 1;
        } catch (error) {
          if (isPlanItemDuplicateError(error)) {
            skippedExistingCount += 1;
            continue;
          }

          throw error;
        }
      }
    });

    return { createdCount, skippedExistingCount };
  }
}

function isPlanItemDuplicateError(error: unknown) {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2002'
  ) {
    return false;
  }
  const target = error.meta?.target;
  // MySQL은 필드 배열 대신 중복된 고유 인덱스 이름을 반환할 수 있다.
  if (typeof target === 'string') {
    return (
      target.split('.').at(-1) ===
      'PlanItem_periodId_recurringRuleId_plannedDate_key'
    );
  }
  return (
    Array.isArray(target) &&
    target.includes('periodId') &&
    target.includes('recurringRuleId') &&
    target.includes('plannedDate')
  );
}
