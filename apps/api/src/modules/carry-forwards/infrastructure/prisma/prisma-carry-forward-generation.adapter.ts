import { Injectable } from '@nestjs/common';
import {
  AccountingPeriodEventType,
  AccountingPeriodStatus,
  BalanceSnapshotKind,
  OpeningBalanceSourceKind
} from '@prisma/client';
import type { PrismaMoneyLike } from '../../../../common/money/prisma-money';
import { fromPrismaMoneyWon } from '../../../../common/money/prisma-money';
import { OperationalAuditPublisher } from '../../../../common/infrastructure/operational/operational-audit-publisher.service';
import { publishPeriodStatusHistoryAudit } from '../../../../common/infrastructure/operational/period-status-history-audit';
import { conflictError } from '../../../../common/application/errors/app-error';
import {
  lockAccountingPeriod,
  assertLockedClosingSnapshot
} from '../../../accounting-periods/public';
import {
  removeUnusedCarryForward,
  readTargetUsageCounts
} from './carry-forward-target';
import { PrismaService } from '../../../../common/prisma/prisma.service';
import type {
  CarryForwardGenerationContext,
  CarryForwardGenerationPort
} from '../../application/ports/carry-forward-generation.port';

/**
 * 이월 생성 포트를 Prisma 저장소 작업으로 구현합니다.
 *
 * 유스케이스는 "어떤 라인을 이월할지"만 결정하고, 이 어댑터는 대상 운영월 생성,
 * 오프닝 스냅샷 저장, 이월 기록 저장, 상태 이력 감사를 한 트랜잭션으로 묶습니다.
 */
@Injectable()
export class PrismaCarryForwardGenerationAdapter implements CarryForwardGenerationPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditPublisher: OperationalAuditPublisher
  ) {}

  async readGenerationContext(
    tenantId: string,
    ledgerId: string,
    fromPeriodId: string,
    nextYear: number,
    nextMonth: number
  ): Promise<CarryForwardGenerationContext> {
    // 이월 가능성 판단에 필요한 네 가지 정보를 병렬로 읽어 유스케이스가 별도 조회 순서를 신경 쓰지 않게 한다.
    const [
      sourcePeriod,
      sourceClosingSnapshot,
      existingRecord,
      existingTargetPeriod,
      netAssetsAccountSubject
    ] = await Promise.all([
      this.prisma.accountingPeriod.findFirst({
        where: {
          id: fromPeriodId,
          tenantId,
          ledgerId
        },
        select: {
          id: true,
          tenantId: true,
          ledgerId: true,
          year: true,
          month: true,
          status: true,
          openingBalanceSnapshot: {
            select: {
              id: true
            }
          }
        }
      }),
      this.prisma.closingSnapshot.findUnique({
        where: {
          periodId: fromPeriodId
        },
        include: {
          lines: {
            include: {
              accountSubject: {
                select: {
                  code: true,
                  subjectKind: true
                }
              }
            }
          }
        }
      }),
      this.prisma.carryForwardRecord.findFirst({
        where: {
          tenantId,
          ledgerId,
          fromPeriodId
        },
        select: {
          id: true
        }
      }),
      this.prisma.accountingPeriod.findFirst({
        where: {
          tenantId,
          ledgerId,
          year: nextYear,
          month: nextMonth
        },
        select: {
          id: true,
          tenantId: true,
          ledgerId: true,
          year: true,
          month: true,
          status: true,
          openingBalanceSnapshot: {
            select: {
              id: true
            }
          }
        }
      }),
      this.prisma.accountSubject.findFirst({
        where: {
          tenantId,
          ledgerId,
          code: '3100',
          subjectKind: 'EQUITY',
          isActive: true
        },
        select: {
          id: true
        }
      })
    ]);

    const targetUsageCounts: Record<string, number> = existingTargetPeriod
      ? await readTargetUsageCounts(this.prisma, {
          tenantId,
          ledgerId,
          targetPeriodId: existingTargetPeriod.id
        })
      : {};
    const targetOperationalUsageCount = Object.values(targetUsageCounts).reduce(
      (sum, count) => sum + count,
      0
    );

    return {
      sourcePeriod,
      sourceClosingSnapshot: sourceClosingSnapshot
        ? {
            ...sourceClosingSnapshot,
            totalAssetAmount: fromPrismaMoneyWon(
              sourceClosingSnapshot.totalAssetAmount
            ),
            totalLiabilityAmount: fromPrismaMoneyWon(
              sourceClosingSnapshot.totalLiabilityAmount
            ),
            totalEquityAmount: fromPrismaMoneyWon(
              sourceClosingSnapshot.totalEquityAmount
            ),
            periodPnLAmount: fromPrismaMoneyWon(
              sourceClosingSnapshot.periodPnLAmount
            ),
            lines: sourceClosingSnapshot.lines.map((line) => ({
              ...line,
              balanceAmount: fromPrismaMoneyWon(line.balanceAmount)
            }))
          }
        : null,
      existingRecord,
      existingTargetPeriod,
      targetOperationalUsageCount,
      netAssetsAccountSubject
    };
  }

  async createCarryForward(
    input: Parameters<CarryForwardGenerationPort['createCarryForward']>[0]
  ): Promise<void> {
    const createdStatusHistory = await this.prisma.$transaction(async (tx) => {
      // 재오픈·마감과의 경합을 방지하고, 검증했던 스냅샷인지 쓰기 직전에 확인한다.
      const source = { ...input, periodId: input.sourcePeriod.id };
      await lockAccountingPeriod(tx, source);
      if (input.existingTargetPeriod) {
        await lockAccountingPeriod(tx, {
          ...input,
          periodId: input.existingTargetPeriod.id
        });
      }
      await assertLockedClosingSnapshot(tx, source);
      // 두 요청이 서로 다른 시점에 읽은 대상 월의 부재를 신뢰하지 않는다.
      if (
        !input.existingTargetPeriod &&
        (await tx.accountingPeriod.findFirst({
          where: {
            tenantId: input.tenantId,
            ledgerId: input.ledgerId,
            year: input.nextYear,
            month: input.nextMonth
          },
          select: { id: true }
        }))
      ) {
        throw conflictError(
          '다음 운영 기간이 이미 생성되었습니다. 목록을 새로고침해 주세요.'
        );
      }
      if (input.existingTargetPeriod) {
        const target = {
          tenantId: input.tenantId,
          ledgerId: input.ledgerId,
          targetPeriodId: input.existingTargetPeriod.id
        };
        if (input.replaceRecordId) {
          await removeUnusedCarryForward(tx, {
            ...target,
            fromPeriodId: input.sourcePeriod.id,
            recordId: input.replaceRecordId
          });
        } else {
          const current = await tx.accountingPeriod.findFirst({
            where: {
              id: target.targetPeriodId,
              tenantId: input.tenantId,
              ledgerId: input.ledgerId
            },
            select: {
              status: true,
              openingBalanceSnapshot: { select: { id: true } }
            }
          });
          const usage = await readTargetUsageCounts(tx, target);
          if (
            current?.status !== 'OPEN' ||
            current.openingBalanceSnapshot ||
            Object.values(usage).some((count) => count > 0)
          ) {
            throw conflictError(
              '다음 운영 기간에 이미 자료가 있어 차기 이월을 생성할 수 없습니다.'
            );
          }
        }
      }

      const targetPeriod =
        input.existingTargetPeriod ??
        (await tx.accountingPeriod.create({
          data: {
            tenantId: input.tenantId,
            ledgerId: input.ledgerId,
            year: input.nextYear,
            month: input.nextMonth,
            startDate: input.nextPeriodBoundary.startDate,
            endDate: input.nextPeriodBoundary.endDate,
            status: AccountingPeriodStatus.OPEN
          }
        }));

      const createdStatusHistory = !input.existingTargetPeriod
        ? await tx.periodStatusHistory.create({
            data: {
              tenantId: input.tenantId,
              ledgerId: input.ledgerId,
              periodId: targetPeriod.id,
              fromStatus: null,
              toStatus: AccountingPeriodStatus.OPEN,
              eventType: AccountingPeriodEventType.OPEN,
              reason: `${input.sourcePeriod.year}-${String(input.sourcePeriod.month).padStart(2, '0')} 이월 생성`,
              ...input.actorRef
            }
          })
        : null;

      const openingBalanceSnapshot = await tx.openingBalanceSnapshot.create({
        data: {
          tenantId: input.tenantId,
          ledgerId: input.ledgerId,
          effectivePeriodId: targetPeriod.id,
          sourceKind: OpeningBalanceSourceKind.CARRY_FORWARD,
          equityAdjustmentKind: input.equityAdjustmentKind,
          equityAdjustmentAmount: input.equityAdjustmentAmount,
          ...input.createdByActorRef
        }
      });

      // 이월 라인이 0건이어도 snapshot과 carryForwardRecord는 생성한다.
      // 그래야 "이월을 검토했지만 넘길 잔액이 없음"이라는 운영 이력이 남는다.
      if (input.carryableLines.length > 0) {
        await tx.balanceSnapshotLine.createMany({
          data: input.carryableLines.map((line) => ({
            snapshotKind: BalanceSnapshotKind.OPENING,
            openingSnapshotId: openingBalanceSnapshot.id,
            accountSubjectId: line.accountSubjectId,
            fundingAccountId: line.fundingAccountId,
            balanceAmount: line.balanceAmount as PrismaMoneyLike
          }))
        });
      }

      await tx.carryForwardRecord.create({
        data: {
          tenantId: input.tenantId,
          ledgerId: input.ledgerId,
          fromPeriodId: input.sourcePeriod.id,
          toPeriodId: targetPeriod.id,
          sourceClosingSnapshotId: input.sourceClosingSnapshotId,
          createdJournalEntryId: null,
          ...input.createdByActorRef
        }
      });

      return createdStatusHistory;
    });

    if (createdStatusHistory) {
      publishPeriodStatusHistoryAudit(
        this.auditPublisher,
        createdStatusHistory
      );
    }
  }
}
