import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  Injectable,
  NotFoundException
} from '@nestjs/common';
import type {
  CollectedTransactionPostingStatus,
  CollectedTransactionSourceKind,
  CollectedTransactionType,
  CollectedTransactionLiabilityRepaymentSource,
  CollectedTransactionVehicleLogSource
} from '@personal-erp/contracts';
import {
  CollectedTransactionStatus,
  FundingAccountDirection,
  LedgerTransactionFlowKind,
  PlanItemStatus,
  Prisma
} from '@prisma/client';
import {
  fromPrismaMoneyWon,
  type PrismaMoneyLike
} from '../../../../common/money/prisma-money';
import { lockCollectingPeriod } from '../../../accounting-periods/public';
import { PrismaService } from '../../../../common/prisma/prisma.service';
import {
  assertCollectedTransactionCanBeDeleted,
  assertCollectedTransactionCanBeUpdated
} from '../../domain/collected-transaction-transition.policy';
import { mapCollectedTransactionTypeToLedgerTransactionCode } from '../../application/mappers/collected-transaction-type.mapper';
import { assessPostingAccountSelection } from '../../domain/posting-account-selection.policy';
import type {
  CollectedTransactionWorkspaceScope,
  CreateCollectedTransactionRecord,
  StoredCollectedTransaction,
  StoredCollectedTransactionDetail,
  UpdateCollectedTransactionRecord
} from '../../application/ports/collected-transaction-store.port';
import { CollectedTransactionStorePort } from '../../application/ports/collected-transaction-store.port';

type CollectedTransactionRecord = {
  id: string;
  occurredOn: Date;
  title: string;
  amount: PrismaMoneyLike;
  ledgerTransactionTypeId: string;
  counterpartyFundingAccountId: string | null;
  fundingAccountDirection: FundingAccountDirection | null;
  status: CollectedTransactionStatus;
  importBatchId: string | null;
  matchedPlanItemId: string | null;
  matchedPlanItem: {
    title: string;
    linkedLiabilityRepayment: {
      id: string;
      liabilityAgreementId: string;
      agreement: {
        lenderName: string;
        productName: string;
      };
    } | null;
  } | null;
  postedJournalEntry: {
    id: string;
    entryNumber: string;
  } | null;
  fundingAccount: {
    name: string;
    type: 'BANK' | 'CASH' | 'CARD';
  };
  counterpartyFundingAccount: {
    name: string;
    type: 'BANK' | 'CASH' | 'CARD';
  } | null;
  category: {
    name: string;
  } | null;
  ledgerTransactionType: {
    flowKind: LedgerTransactionFlowKind;
    name: string;
    postingPolicyKey: import('@prisma/client').PostingPolicyKey;
  };
  linkedFuelLog?: {
    id: string;
    vehicle: {
      id: string;
      name: string;
    };
  } | null;
  linkedMaintenanceLog?: {
    id: string;
    vehicle: {
      id: string;
      name: string;
    };
  } | null;
};

type CollectedTransactionDetailRecord = CollectedTransactionRecord & {
  fundingAccountId: string;
  categoryId: string | null;
  memo: string | null;
};

@Injectable()
export class PrismaCollectedTransactionStoreAdapter implements CollectedTransactionStorePort {
  constructor(private readonly prisma: PrismaService) {}

  async findRecentInWorkspace(
    workspace: CollectedTransactionWorkspaceScope
  ): Promise<StoredCollectedTransaction[]> {
    const transactions = await this.prisma.collectedTransaction.findMany({
      where: {
        tenantId: workspace.tenantId,
        ledgerId: workspace.ledgerId
      },
      select: buildCollectedTransactionSelect(),
      orderBy: [{ occurredOn: 'desc' }, { createdAt: 'desc' }]
    });

    return transactions.map(mapCollectedTransactionRecordToStoredTransaction);
  }

  async findByIdInWorkspace(
    workspace: CollectedTransactionWorkspaceScope,
    collectedTransactionId: string
  ): Promise<StoredCollectedTransactionDetail | null> {
    const transaction = await this.prisma.collectedTransaction.findFirst({
      where: {
        id: collectedTransactionId,
        tenantId: workspace.tenantId,
        ledgerId: workspace.ledgerId
      },
      select: buildCollectedTransactionDetailSelect()
    });

    return transaction
      ? mapCollectedTransactionRecordToStoredTransactionDetail(transaction)
      : null;
  }

  async createInWorkspace(
    record: CreateCollectedTransactionRecord
  ): Promise<StoredCollectedTransaction> {
    return this.prisma.$transaction(async (tx) => {
      await lockCollectingPeriod(tx, record);
      const postingSetup = await this.resolvePostingSetupInClient(tx, record);
      const created = await tx.collectedTransaction.create({
        data: {
          tenantId: record.tenantId,
          ledgerId: record.ledgerId,
          periodId: record.periodId,
          ledgerTransactionTypeId: postingSetup.ledgerTransactionTypeId,
          fundingAccountId: record.fundingAccountId,
          counterpartyFundingAccountId:
            record.counterpartyFundingAccountId ?? null,
          fundingAccountDirection: postingSetup.fundingAccountDirection,
          categoryId: record.categoryId,
          title: record.title,
          occurredOn: record.businessDate,
          amount: record.amountWon,
          status: postingSetup.status,
          memo: record.memo
        },
        select: buildCollectedTransactionSelect()
      });

      return mapCollectedTransactionRecordToStoredTransaction(created);
    });
  }

  async updateInWorkspace(
    workspace: CollectedTransactionWorkspaceScope,
    record: UpdateCollectedTransactionRecord
  ): Promise<StoredCollectedTransaction> {
    return this.prisma.$transaction(async (tx) => {
      await lockCollectingPeriod(tx, {
        ...workspace,
        periodId: record.periodId
      });
      const current = await tx.collectedTransaction.findFirst({
        where: {
          id: record.id,
          tenantId: workspace.tenantId,
          ledgerId: workspace.ledgerId
        },
        select: {
          status: true,
          postedJournalEntry: {
            select: {
              id: true
            }
          },
          linkedFuelLog: {
            select: {
              id: true
            }
          },
          linkedMaintenanceLog: {
            select: {
              id: true
            }
          },
          matchedPlanItem: {
            select: {
              linkedLiabilityRepayment: {
                select: {
                  id: true
                }
              }
            }
          }
        }
      });

      if (!current) {
        throw new NotFoundException('Collected transaction not found');
      }

      assertCollectedTransactionCanBeManagedDirectly({
        linkedFuelLogId: current.linkedFuelLog?.id ?? null,
        linkedMaintenanceLogId: current.linkedMaintenanceLog?.id ?? null,
        linkedLiabilityRepaymentScheduleId:
          current.matchedPlanItem?.linkedLiabilityRepayment?.id ?? null
      });

      assertCollectedTransactionCanBeUpdated({
        postingStatus: mapCollectedTransactionPostingStatus(current.status),
        postedJournalEntryId: current.postedJournalEntry?.id ?? null
      });

      const postingSetup = await this.resolvePostingSetupInClient(tx, {
        ...record,
        tenantId: workspace.tenantId,
        ledgerId: workspace.ledgerId
      });

      const result = await tx.collectedTransaction.updateMany({
        where: {
          id: record.id,
          tenantId: workspace.tenantId,
          ledgerId: workspace.ledgerId,
          status: {
            in: [
              CollectedTransactionStatus.COLLECTED,
              CollectedTransactionStatus.REVIEWED,
              CollectedTransactionStatus.READY_TO_POST
            ]
          }
        },
        data: {
          periodId: record.periodId,
          ledgerTransactionTypeId: postingSetup.ledgerTransactionTypeId,
          fundingAccountId: record.fundingAccountId,
          counterpartyFundingAccountId:
            record.counterpartyFundingAccountId ?? null,
          fundingAccountDirection: postingSetup.fundingAccountDirection,
          categoryId: record.categoryId,
          title: record.title,
          occurredOn: record.businessDate,
          amount: record.amountWon,
          status: postingSetup.status,
          memo: record.memo
        }
      });

      if (result.count === 0) {
        const latest = await tx.collectedTransaction.findFirst({
          where: {
            id: record.id,
            tenantId: workspace.tenantId,
            ledgerId: workspace.ledgerId
          },
          select: {
            status: true,
            postedJournalEntry: {
              select: {
                id: true
              }
            }
          }
        });

        if (!latest) {
          throw new NotFoundException('Collected transaction not found');
        }

        assertCollectedTransactionCanBeUpdated({
          postingStatus: mapCollectedTransactionPostingStatus(latest.status),
          postedJournalEntryId: latest.postedJournalEntry?.id ?? null
        });

        throw new ConflictException(
          'Collected transaction could not be updated in the current state.'
        );
      }

      const updated = await tx.collectedTransaction.findFirst({
        where: {
          id: record.id,
          tenantId: workspace.tenantId,
          ledgerId: workspace.ledgerId
        },
        select: buildCollectedTransactionSelect()
      });

      if (!updated) {
        throw new NotFoundException('Collected transaction not found');
      }

      return mapCollectedTransactionRecordToStoredTransaction(updated);
    });
  }

  async deleteInWorkspace(
    workspace: CollectedTransactionWorkspaceScope,
    collectedTransactionId: string
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.collectedTransaction.findFirst({
        where: {
          id: collectedTransactionId,
          tenantId: workspace.tenantId,
          ledgerId: workspace.ledgerId
        },
        select: {
          matchedPlanItemId: true,
          status: true,
          postedJournalEntry: {
            select: {
              id: true
            }
          },
          linkedFuelLog: {
            select: {
              id: true
            }
          },
          linkedMaintenanceLog: {
            select: {
              id: true
            }
          },
          matchedPlanItem: {
            select: {
              linkedLiabilityRepayment: {
                select: {
                  id: true
                }
              }
            }
          }
        }
      });

      if (!current) {
        return false;
      }

      assertCollectedTransactionCanBeManagedDirectly({
        linkedFuelLogId: current.linkedFuelLog?.id ?? null,
        linkedMaintenanceLogId: current.linkedMaintenanceLog?.id ?? null,
        linkedLiabilityRepaymentScheduleId:
          current.matchedPlanItem?.linkedLiabilityRepayment?.id ?? null
      });

      assertCollectedTransactionCanBeDeleted({
        postingStatus: mapCollectedTransactionPostingStatus(current.status),
        postedJournalEntryId: current.postedJournalEntry?.id ?? null
      });

      const result = await tx.collectedTransaction.deleteMany({
        where: {
          id: collectedTransactionId,
          tenantId: workspace.tenantId,
          ledgerId: workspace.ledgerId,
          status: {
            in: [
              CollectedTransactionStatus.COLLECTED,
              CollectedTransactionStatus.REVIEWED,
              CollectedTransactionStatus.READY_TO_POST
            ]
          }
        }
      });

      if (result.count > 0) {
        if (current.matchedPlanItemId) {
          await tx.planItem.update({
            where: {
              id: current.matchedPlanItemId
            },
            data: {
              status: PlanItemStatus.DRAFT
            }
          });
        }

        return true;
      }

      return false;
    });
  }

  private async resolvePostingSetupInClient(
    client: Pick<Prisma.TransactionClient, 'ledgerTransactionType' | 'account'>,
    record: CollectedTransactionWorkspaceScope &
      Pick<
        UpdateCollectedTransactionRecord,
        | 'type'
        | 'ledgerTransactionTypeId'
        | 'fundingAccountId'
        | 'counterpartyFundingAccountId'
        | 'fundingAccountDirection'
        | 'categoryId'
      >
  ) {
    const fundingAccounts = await client.account.findMany({
      where: {
        tenantId: record.tenantId,
        ledgerId: record.ledgerId,
        id: {
          in: [
            record.fundingAccountId,
            ...(record.counterpartyFundingAccountId
              ? [record.counterpartyFundingAccountId]
              : [])
          ]
        }
      },
      select: { id: true, type: true }
    });
    const primary = fundingAccounts.find(
      (account) => account.id === record.fundingAccountId
    );
    const counterparty = record.counterpartyFundingAccountId
      ? fundingAccounts.find(
          (account) => account.id === record.counterpartyFundingAccountId
        )
      : null;

    if (!primary || (record.counterpartyFundingAccountId && !counterparty)) {
      throw new BadRequestException(
        '현재 Ledger에서 선택한 자금수단을 찾을 수 없습니다.'
      );
    }

    const ledgerTransactionType = await client.ledgerTransactionType.findFirst({
      where: {
        tenantId: record.tenantId,
        ledgerId: record.ledgerId,
        ...(record.ledgerTransactionTypeId
          ? { id: record.ledgerTransactionTypeId }
          : {
              code: mapCollectedTransactionTypeToLedgerTransactionCode(
                record.type,
                primary.type
              )
            }),
        isActive: true
      },
      select: {
        id: true,
        flowKind: true,
        postingPolicyKey: true
      }
    });

    if (!ledgerTransactionType) {
      if (record.ledgerTransactionTypeId) {
        throw new BadRequestException(
          '선택한 거래유형을 현재 장부에서 사용할 수 없습니다.'
        );
      }
      throw new InternalServerErrorException(
        '현재 Ledger에 수집 거래용 기본 거래유형 마스터가 준비되어 있지 않습니다.'
      );
    }

    if (
      record.ledgerTransactionTypeId &&
      (ledgerTransactionType.postingPolicyKey === 'OPENING_BALANCE' ||
        ledgerTransactionType.postingPolicyKey === 'CARRY_FORWARD' ||
        mapLedgerTransactionFlowKindToCollectedTransactionType(
          ledgerTransactionType.flowKind
        ) !== record.type)
    ) {
      throw new BadRequestException(
        '선택한 거래유형과 수집 거래 구분이 일치하지 않습니다.'
      );
    }

    const assessment = assessPostingAccountSelection({
      postingPolicyKey: ledgerTransactionType.postingPolicyKey,
      fundingAccountId: primary.id,
      fundingAccountType: primary.type,
      counterpartyFundingAccountId: counterparty?.id ?? null,
      counterpartyFundingAccountType: counterparty?.type ?? null,
      fundingAccountDirection: record.fundingAccountDirection,
      categoryId: record.categoryId
    });

    if (assessment.validationError) {
      throw new BadRequestException(assessment.validationError);
    }

    return {
      ledgerTransactionTypeId: ledgerTransactionType.id,
      fundingAccountDirection: assessment.direction
        ? FundingAccountDirection[assessment.direction]
        : null,
      status: CollectedTransactionStatus[assessment.status]
    };
  }
}

function buildCollectedTransactionSelect() {
  return {
    id: true,
    occurredOn: true,
    title: true,
    amount: true,
    ledgerTransactionTypeId: true,
    counterpartyFundingAccountId: true,
    fundingAccountDirection: true,
    status: true,
    importBatchId: true,
    matchedPlanItemId: true,
    matchedPlanItem: {
      select: {
        title: true,
        linkedLiabilityRepayment: {
          select: {
            id: true,
            liabilityAgreementId: true,
            agreement: {
              select: {
                lenderName: true,
                productName: true
              }
            }
          }
        }
      }
    },
    postedJournalEntry: {
      select: {
        id: true,
        entryNumber: true
      }
    },
    fundingAccount: {
      select: {
        name: true,
        type: true
      }
    },
    counterpartyFundingAccount: {
      select: {
        name: true,
        type: true
      }
    },
    category: {
      select: {
        name: true
      }
    },
    ledgerTransactionType: {
      select: {
        flowKind: true,
        name: true,
        postingPolicyKey: true
      }
    },
    linkedFuelLog: {
      select: {
        id: true,
        vehicle: {
          select: {
            id: true,
            name: true
          }
        }
      }
    },
    linkedMaintenanceLog: {
      select: {
        id: true,
        vehicle: {
          select: {
            id: true,
            name: true
          }
        }
      }
    }
  } as const;
}

function buildCollectedTransactionDetailSelect() {
  return {
    ...buildCollectedTransactionSelect(),
    fundingAccountId: true,
    categoryId: true,
    memo: true
  } as const;
}

function mapCollectedTransactionRecordToStoredTransaction(
  transaction: CollectedTransactionRecord
): StoredCollectedTransaction {
  return {
    id: transaction.id,
    businessDate: transaction.occurredOn,
    title: transaction.title,
    type: mapLedgerTransactionFlowKindToCollectedTransactionType(
      transaction.ledgerTransactionType.flowKind
    ),
    amountWon: fromPrismaMoneyWon(transaction.amount),
    ledgerTransactionTypeId: transaction.ledgerTransactionTypeId,
    ledgerTransactionTypeName: transaction.ledgerTransactionType.name,
    postingPolicyKey: transaction.ledgerTransactionType.postingPolicyKey,
    fundingAccountDirection: transaction.fundingAccountDirection,
    counterpartyFundingAccountId: transaction.counterpartyFundingAccountId,
    origin: mapCollectedTransactionSourceKind(transaction),
    status: mapCollectedTransactionPostingStatus(transaction.status),
    account: {
      name: transaction.fundingAccount.name
    },
    counterpartyAccount: transaction.counterpartyFundingAccount
      ? { name: transaction.counterpartyFundingAccount.name }
      : null,
    category: transaction.category
      ? {
          name: transaction.category.name
        }
      : null,
    matchedPlanItemId: transaction.matchedPlanItemId,
    matchedPlanItemTitle: transaction.matchedPlanItem?.title ?? null,
    postedJournalEntryId: transaction.postedJournalEntry?.id ?? null,
    postedJournalEntryNumber:
      transaction.postedJournalEntry?.entryNumber ?? null,
    ...buildLiabilityRepaymentSourceFields(transaction),
    ...buildVehicleLogSourceFields(transaction)
  };
}

function mapCollectedTransactionRecordToStoredTransactionDetail(
  transaction: CollectedTransactionDetailRecord
): StoredCollectedTransactionDetail {
  const base = mapCollectedTransactionRecordToStoredTransaction(transaction);

  return {
    ...base,
    fundingAccountId: transaction.fundingAccountId,
    counterpartyFundingAccountId: transaction.counterpartyFundingAccountId,
    categoryId: transaction.categoryId,
    memo: transaction.memo
  };
}

function mapLedgerTransactionFlowKindToCollectedTransactionType(
  flowKind: LedgerTransactionFlowKind
): CollectedTransactionType {
  switch (flowKind) {
    case LedgerTransactionFlowKind.INCOME:
      return 'INCOME';
    case LedgerTransactionFlowKind.TRANSFER:
    case LedgerTransactionFlowKind.OPENING_BALANCE:
    case LedgerTransactionFlowKind.CARRY_FORWARD:
      return 'TRANSFER';
    case LedgerTransactionFlowKind.ADJUSTMENT:
      return 'REVERSAL';
    case LedgerTransactionFlowKind.EXPENSE:
    default:
      return 'EXPENSE';
  }
}

function mapCollectedTransactionSourceKind(
  transaction: Pick<
    CollectedTransactionRecord,
    | 'importBatchId'
    | 'matchedPlanItemId'
    | 'matchedPlanItem'
    | 'linkedFuelLog'
    | 'linkedMaintenanceLog'
  >
): CollectedTransactionSourceKind {
  if (transaction.matchedPlanItem?.linkedLiabilityRepayment) {
    return 'LIABILITY_REPAYMENT';
  }

  if (transaction.importBatchId) {
    return 'IMPORT';
  }

  if (transaction.matchedPlanItemId) {
    return 'RECURRING';
  }

  if (transaction.linkedFuelLog || transaction.linkedMaintenanceLog) {
    return 'VEHICLE_LOG';
  }

  return 'MANUAL';
}

function buildLiabilityRepaymentSourceFields(
  transaction: Pick<CollectedTransactionRecord, 'matchedPlanItem'>
): {
  sourceLiabilityRepayment?: CollectedTransactionLiabilityRepaymentSource;
} {
  const repayment = transaction.matchedPlanItem?.linkedLiabilityRepayment;

  if (!repayment) {
    return {};
  }

  return {
    sourceLiabilityRepayment: {
      repaymentScheduleId: repayment.id,
      liabilityAgreementId: repayment.liabilityAgreementId,
      liabilityAgreementTitle: [
        repayment.agreement.lenderName,
        repayment.agreement.productName
      ]
        .filter(Boolean)
        .join(' ')
    }
  };
}

function buildVehicleLogSourceFields(
  transaction: Pick<
    CollectedTransactionRecord,
    'linkedFuelLog' | 'linkedMaintenanceLog'
  >
): { sourceVehicleLog?: CollectedTransactionVehicleLogSource } {
  if (transaction.linkedFuelLog) {
    return {
      sourceVehicleLog: {
        kind: 'FUEL',
        logId: transaction.linkedFuelLog.id,
        vehicleId: transaction.linkedFuelLog.vehicle.id,
        vehicleName: transaction.linkedFuelLog.vehicle.name
      }
    };
  }

  if (transaction.linkedMaintenanceLog) {
    return {
      sourceVehicleLog: {
        kind: 'MAINTENANCE',
        logId: transaction.linkedMaintenanceLog.id,
        vehicleId: transaction.linkedMaintenanceLog.vehicle.id,
        vehicleName: transaction.linkedMaintenanceLog.vehicle.name
      }
    };
  }

  return {};
}

function mapCollectedTransactionPostingStatus(
  status: CollectedTransactionStatus
): CollectedTransactionPostingStatus {
  switch (status) {
    case CollectedTransactionStatus.COLLECTED:
      return 'COLLECTED';
    case CollectedTransactionStatus.REVIEWED:
      return 'REVIEWED';
    case CollectedTransactionStatus.READY_TO_POST:
      return 'READY_TO_POST';
    case CollectedTransactionStatus.POSTED:
      return 'POSTED';
    case CollectedTransactionStatus.CORRECTED:
      return 'CORRECTED';
    case CollectedTransactionStatus.LOCKED:
      return 'LOCKED';
    default:
      return 'REVIEWED';
  }
}

function assertCollectedTransactionCanBeManagedDirectly(input: {
  linkedFuelLogId: string | null;
  linkedMaintenanceLogId: string | null;
  linkedLiabilityRepaymentScheduleId: string | null;
}) {
  if (
    !input.linkedFuelLogId &&
    !input.linkedMaintenanceLogId &&
    !input.linkedLiabilityRepaymentScheduleId
  ) {
    return;
  }

  if (input.linkedLiabilityRepaymentScheduleId) {
    throw new BadRequestException(
      '부채 상환 예정에서 생성된 수집거래는 부채 관리 화면에서만 수정하거나 연결 상태를 확인할 수 있습니다.'
    );
  }

  throw new BadRequestException(
    '차량 연료/정비 기록에서 생성된 수집거래는 차량 운영 화면에서만 수정하거나 연결 해제할 수 있습니다.'
  );
}
