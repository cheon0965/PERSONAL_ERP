import { Injectable } from '@nestjs/common';
import { notFoundError } from '../../../../common/application/errors/app-error';
import { PrismaService } from '../../../../common/prisma/prisma.service';
import {
  lockAccountingPeriod,
  mapAccountingPeriodRecordToItem
} from '../../../accounting-periods/public';
import { CarryForwardCancellationPort } from '../../application/ports/carry-forward-cancellation.port';
import { removeUnusedCarryForward } from './carry-forward-target';
import { mapCarryForwardRecordToItem } from '../mappers/carry-forward.mapper';
import { CarryForwardsService } from '../services/carry-forwards.service';

@Injectable()
export class PrismaCarryForwardCancellationAdapter implements CarryForwardCancellationPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly carryForwardsService: CarryForwardsService
  ) {}

  async cancelInWorkspace(
    input: Parameters<CarryForwardCancellationPort['cancelInWorkspace']>[0]
  ) {
    const current = await this.prisma.carryForwardRecord.findFirst({
      where: {
        tenantId: input.tenantId,
        ledgerId: input.ledgerId,
        ...(input.carryForwardRecordId
          ? { id: input.carryForwardRecordId }
          : {}),
        ...(input.fromPeriodId ? { fromPeriodId: input.fromPeriodId } : {})
      }
    });
    if (!current)
      throw notFoundError('취소할 차기 이월 기록을 찾을 수 없습니다.');
    const cancellationResult = await this.prisma.$transaction(async (tx) => {
      await lockAccountingPeriod(tx, {
        ...input,
        periodId: current.fromPeriodId
      });
      await lockAccountingPeriod(tx, {
        ...input,
        periodId: current.toPeriodId
      });
      return removeUnusedCarryForward(tx, {
        ...input,
        fromPeriodId: current.fromPeriodId,
        targetPeriodId: current.toPeriodId,
        recordId: current.id
      });
    });
    const canceledRecord = cancellationResult.record;
    const [sourcePeriod, targetPeriod] = await Promise.all([
      this.carryForwardsService.findPeriodByIdInWorkspace(
        input.tenantId,
        input.ledgerId,
        canceledRecord.fromPeriodId
      ),
      this.carryForwardsService.findPeriodByIdInWorkspace(
        input.tenantId,
        input.ledgerId,
        canceledRecord.toPeriodId
      )
    ]);

    if (!sourcePeriod || !targetPeriod) {
      throw notFoundError(
        '취소 이후 운영 기간 정보를 다시 불러오지 못했습니다.'
      );
    }

    return {
      carryForwardRecord: mapCarryForwardRecordToItem(canceledRecord),
      sourcePeriod: mapAccountingPeriodRecordToItem(sourcePeriod),
      targetPeriod: mapAccountingPeriodRecordToItem(targetPeriod),
      canceledOpeningBalanceSnapshotId:
        cancellationResult.openingBalanceSnapshotId
    };
  }
}
