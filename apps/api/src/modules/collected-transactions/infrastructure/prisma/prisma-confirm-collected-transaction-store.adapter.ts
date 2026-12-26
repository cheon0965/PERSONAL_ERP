import {
  BadRequestException,
  ConflictException,
  Injectable
} from '@nestjs/common';
import {
  AccountingPeriodStatus,
  CollectedTransactionStatus,
  LiabilityRepaymentScheduleStatus,
  PlanItemStatus,
  Prisma
} from '@prisma/client';
import {
  fromPrismaMoneyWon,
  type PrismaMoneyLike
} from '../../../../common/money/prisma-money';
import { PrismaService } from '../../../../common/prisma/prisma.service';
import { mapJournalEntryRecordToItem } from '../../../journal-entries/public';
import {
  assertConfirmationAllowed,
  assertConfirmationTransactionFound,
  assertConfirmationTransactionHasPeriod
} from '../../application/policies/confirm-collected-transaction.validator';
import {
  ConfirmCollectedTransactionStorePort,
  ConfirmTransactionContext,
  type AllocatedConfirmationEntryNumber,
  type ConfirmationCollectedTransaction,
  type CollectedTransactionStatusValue,
  type ConfirmationWorkspaceScope,
  type CreateConfirmationJournalEntryInput,
  type JournalEntryStatusValue
} from '../../application/ports/confirm-collected-transaction-store.port';

/**
 * 수집 거래 확정 포트를 Prisma 트랜잭션 구현으로 연결하는 어댑터입니다.
 *
 * 유스케이스는 "확정에 필요한 회계 상태 전이"만 알고, 이 파일은 실제 Prisma include,
 * 금액 `Decimal` 변환, `updateMany` 기반 낙관적 잠금, 전표 라인 생성 세부사항을 책임집니다.
 */
const subjectSelection = {
  select: { id: true, ledgerId: true, subjectKind: true, isActive: true }
} as const;
const repaymentCategorySelection = {
  select: {
    ledgerId: true,
    kind: true,
    isActive: true,
    defaultAccountSubject: subjectSelection
  }
} as const;

const confirmationCollectedTransactionInclude = {
  period: {
    select: {
      id: true,
      year: true,
      month: true,
      status: true
    }
  },
  fundingAccount: {
    select: {
      id: true,
      name: true,
      type: true,
      linkedAccountSubject: {
        select: {
          id: true,
          ledgerId: true,
          subjectKind: true,
          isActive: true
        }
      }
    }
  },
  counterpartyFundingAccount: {
    select: {
      id: true,
      name: true,
      type: true,
      linkedAccountSubject: {
        select: {
          id: true,
          ledgerId: true,
          subjectKind: true,
          isActive: true
        }
      }
    }
  },
  category: {
    select: {
      id: true,
      kind: true,
      defaultAccountSubject: {
        select: {
          id: true,
          ledgerId: true,
          subjectKind: true,
          isActive: true
        }
      }
    }
  },
  ledgerTransactionType: {
    select: {
      id: true,
      name: true,
      postingPolicyKey: true
    }
  },
  matchedPlanItem: {
    select: {
      linkedLiabilityRepayment: {
        select: {
          id: true,
          principalAmount: true,
          interestAmount: true,
          feeAmount: true,
          totalAmount: true,
          postedJournalEntryId: true,
          agreement: {
            select: {
              liabilityAccountSubject: subjectSelection,
              interestExpenseCategory: repaymentCategorySelection,
              feeExpenseCategory: repaymentCategorySelection
            }
          }
        }
      }
    }
  },
  importedRow: {
    select: {
      id: true,
      batchId: true,
      rawPayload: true
    }
  },
  postedJournalEntry: {
    select: {
      id: true
    }
  }
} satisfies Prisma.CollectedTransactionInclude;

const confirmationJournalEntryItemInclude =
  Prisma.validator<Prisma.JournalEntryInclude>()({
    sourceCollectedTransaction: {
      select: {
        id: true,
        title: true,
        status: true
      }
    },
    reversesJournalEntry: {
      select: {
        id: true,
        entryNumber: true
      }
    },
    reversedByJournalEntry: {
      select: {
        id: true,
        entryNumber: true
      }
    },
    correctsJournalEntry: {
      select: {
        id: true,
        entryNumber: true
      }
    },
    correctionEntries: {
      select: {
        id: true,
        entryNumber: true
      },
      orderBy: {
        createdAt: 'asc'
      }
    },
    lines: {
      include: {
        accountSubject: {
          select: {
            code: true,
            name: true
          }
        },
        fundingAccount: {
          select: {
            name: true
          }
        }
      },
      orderBy: {
        lineNumber: 'asc'
      }
    }
  });

type PrismaConfirmationRecord = Prisma.CollectedTransactionGetPayload<{
  include: typeof confirmationCollectedTransactionInclude;
}>;

function mapPrismaToConfirmationCollectedTransaction(
  record: PrismaConfirmationRecord
): ConfirmationCollectedTransaction {
  // 유스케이스는 숫자 원화와 최소 관계 정보만 필요하므로 Prisma Decimal과 깊은 관계 구조를 여기서 평평하게 만든다.
  return {
    id: record.id,
    updatedAt: record.updatedAt,
    ledgerId: record.ledgerId,
    occurredOn: record.occurredOn,
    title: record.title,
    memo: record.memo,
    amount: fromPrismaMoneyWon(record.amount as PrismaMoneyLike),
    status: record.status,
    matchedPlanItemId: record.matchedPlanItemId,
    matchedLiabilityRepaymentSchedule: record.matchedPlanItem
      ?.linkedLiabilityRepayment
      ? {
          id: record.matchedPlanItem.linkedLiabilityRepayment.id,
          principalAmount: fromPrismaMoneyWon(
            record.matchedPlanItem.linkedLiabilityRepayment
              .principalAmount as PrismaMoneyLike
          ),
          interestAmount: fromPrismaMoneyWon(
            record.matchedPlanItem.linkedLiabilityRepayment
              .interestAmount as PrismaMoneyLike
          ),
          feeAmount: fromPrismaMoneyWon(
            record.matchedPlanItem.linkedLiabilityRepayment
              .feeAmount as PrismaMoneyLike
          ),
          totalAmount: fromPrismaMoneyWon(
            record.matchedPlanItem.linkedLiabilityRepayment
              .totalAmount as PrismaMoneyLike
          ),
          postedJournalEntryId:
            record.matchedPlanItem.linkedLiabilityRepayment
              .postedJournalEntryId,
          ...record.matchedPlanItem.linkedLiabilityRepayment.agreement
        }
      : null,
    period: record.period
      ? {
          id: record.period.id,
          year: record.period.year,
          month: record.period.month,
          status: record.period.status
        }
      : null,
    fundingAccount: {
      id: record.fundingAccount.id,
      name: record.fundingAccount.name,
      type: record.fundingAccount.type,
      linkedAccountSubject: record.fundingAccount.linkedAccountSubject
    },
    counterpartyFundingAccount: record.counterpartyFundingAccount,
    fundingAccountDirection: record.fundingAccountDirection,
    category: record.category,
    ledgerTransactionType: {
      id: record.ledgerTransactionType.id,
      name: record.ledgerTransactionType.name,
      postingPolicyKey: record.ledgerTransactionType.postingPolicyKey
    },
    importedRow: record.importedRow
      ? {
          id: record.importedRow.id,
          batchId: record.importedRow.batchId,
          rawPayload: record.importedRow.rawPayload
        }
      : null,
    postedJournalEntry: record.postedJournalEntry
      ? { id: record.postedJournalEntry.id }
      : null
  };
}

@Injectable()
export class PrismaConfirmCollectedTransactionStoreAdapter implements ConfirmCollectedTransactionStorePort {
  constructor(private readonly prisma: PrismaService) {}

  async findReadyIds(
    scope: ConfirmationWorkspaceScope,
    requestedIds: string[] | null
  ): Promise<string[]> {
    const records = await this.prisma.collectedTransaction.findMany({
      where: {
        tenantId: scope.tenantId,
        ledgerId: scope.ledgerId,
        status: CollectedTransactionStatus.READY_TO_POST,
        ...(requestedIds ? { id: { in: requestedIds } } : {})
      },
      select: {
        id: true
      },
      orderBy: [{ occurredOn: 'asc' }, { createdAt: 'asc' }]
    });

    return records.map((record) => record.id);
  }

  async findForConfirmation(
    scope: ConfirmationWorkspaceScope,
    collectedTransactionId: string
  ): Promise<ConfirmationCollectedTransaction | null> {
    const record = await this.prisma.collectedTransaction.findFirst({
      where: {
        id: collectedTransactionId,
        tenantId: scope.tenantId,
        ledgerId: scope.ledgerId
      },
      include: confirmationCollectedTransactionInclude
    });

    return record ? mapPrismaToConfirmationCollectedTransaction(record) : null;
  }

  async runInTransaction<T>(
    fn: (ctx: ConfirmTransactionContext) => Promise<T>
  ): Promise<T> {
    // 전표 번호 할당과 수집 거래 선점이 반드시 같은 트랜잭션에서 일어나도록
    // 유스케이스에 Prisma TransactionClient 대신 제한된 컨텍스트만 넘긴다.
    return this.prisma.$transaction(async (tx) => {
      const ctx = new PrismaConfirmTransactionContext(tx);
      return fn(ctx);
    });
  }
}

class PrismaConfirmTransactionContext extends ConfirmTransactionContext {
  constructor(private readonly tx: Prisma.TransactionClient) {
    super();
  }

  async findLatestForConfirmation(
    scope: ConfirmationWorkspaceScope,
    collectedTransactionId: string
  ): Promise<ConfirmationCollectedTransaction | null> {
    const record = await this.tx.collectedTransaction.findFirst({
      where: {
        id: collectedTransactionId,
        tenantId: scope.tenantId,
        ledgerId: scope.ledgerId
      },
      include: confirmationCollectedTransactionInclude
    });

    return record ? mapPrismaToConfirmationCollectedTransaction(record) : null;
  }

  async findActiveAccountSubjects(
    scope: ConfirmationWorkspaceScope,
    codes: readonly string[]
  ): Promise<Array<{ id: string; code: string }>> {
    return this.tx.accountSubject.findMany({
      where: {
        tenantId: scope.tenantId,
        ledgerId: scope.ledgerId,
        code: { in: [...codes] },
        isActive: true
      },
      select: {
        id: true,
        code: true
      }
    });
  }

  async allocateJournalEntryNumber(
    scope: ConfirmationWorkspaceScope,
    periodId: string
  ): Promise<AllocatedConfirmationEntryNumber> {
    const period = await this.tx.accountingPeriod.findFirst({
      where: {
        id: periodId,
        tenantId: scope.tenantId,
        ledgerId: scope.ledgerId
      }
    });

    if (!period) {
      throw new BadRequestException(
        '전표를 기록할 운영 기간을 찾을 수 없습니다.'
      );
    }

    assertJournalWritePeriodClaimable(period.status);

    const allocated = await this.tx.accountingPeriod.updateMany({
      where: {
        id: period.id,
        tenantId: scope.tenantId,
        ledgerId: scope.ledgerId,
        status: {
          in: [AccountingPeriodStatus.OPEN, AccountingPeriodStatus.IN_REVIEW]
        }
      },
      data: {
        nextJournalEntrySequence: {
          increment: 1
        }
      }
    });

    if (allocated.count !== 1) {
      throw new ConflictException(
        '운영 기간 상태가 변경되어 전표 번호를 할당하지 못했습니다. 다시 시도해 주세요.'
      );
    }

    const result = await this.tx.accountingPeriod.findFirst({
      where: {
        id: period.id,
        tenantId: scope.tenantId,
        ledgerId: scope.ledgerId
      }
    });

    if (!result) {
      throw new BadRequestException(
        '전표를 기록할 운영 기간을 찾을 수 없습니다.'
      );
    }

    return {
      period: {
        id: result.id,
        year: result.year,
        month: result.month
      },
      sequence: result.nextJournalEntrySequence - 1
    };
  }

  async claimForConfirmation(input: {
    tenantId: string;
    ledgerId: string;
    collectedTransactionId: string;
    expected: ConfirmationCollectedTransaction;
  }): Promise<{ count: number }> {
    // 같은 상태를 유지하는 수정도 감지한다. 같은 밀리초에 수정돼도 분개 원본이 일치해야 한다.
    const { expected } = input;
    const result = await this.tx.collectedTransaction.updateMany({
      where: {
        id: input.collectedTransactionId,
        tenantId: input.tenantId,
        ledgerId: input.ledgerId,
        status: { in: [expected.status] },
        updatedAt: expected.updatedAt,
        amount: expected.amount,
        occurredOn: expected.occurredOn,
        periodId: expected.period?.id ?? null,
        ledgerTransactionTypeId: expected.ledgerTransactionType.id,
        fundingAccountId: expected.fundingAccount.id,
        counterpartyFundingAccountId:
          expected.counterpartyFundingAccount?.id ?? null,
        fundingAccountDirection: expected.fundingAccountDirection,
        categoryId: expected.category?.id ?? null,
        matchedPlanItemId: expected.matchedPlanItemId,
        title: expected.title,
        memo: expected.memo
      },
      data: {
        status: CollectedTransactionStatus.POSTED
      }
    });

    return { count: result.count };
  }

  async assertClaimSucceeded(input: {
    tenantId: string;
    ledgerId: string;
    collectedTransactionId: string;
    updatedCount: number;
  }): Promise<void> {
    if (input.updatedCount === 1) {
      return;
    }

    // 실패 원인을 현재 상태 기준으로 다시 검증해 "이미 처리됨"과 "기간 잠김" 같은 도메인 오류를 유지한다.
    const current = await this.tx.collectedTransaction.findFirst({
      where: {
        id: input.collectedTransactionId,
        tenantId: input.tenantId,
        ledgerId: input.ledgerId
      },
      include: {
        period: {
          select: {
            id: true,
            year: true,
            month: true,
            status: true
          }
        },
        postedJournalEntry: {
          select: {
            id: true
          }
        }
      }
    });

    assertConfirmationTransactionFound(current);
    assertConfirmationTransactionHasPeriod(current);
    assertConfirmationAllowed({
      status: current.status,
      periodStatus: current.period.status,
      postedJournalEntryId: current.postedJournalEntry?.id ?? null
    });

    throw new ConflictException(
      'Collected transaction changed during confirmation. Please retry.'
    );
  }

  async createJournalEntry(input: CreateConfirmationJournalEntryInput) {
    const record = await this.tx.journalEntry.create({
      data: {
        tenantId: input.tenantId,
        ledgerId: input.ledgerId,
        periodId: input.periodId,
        entryNumber: input.entryNumber,
        entryDate: input.entryDate,
        sourceKind: input.sourceKind,
        sourceCollectedTransactionId: input.sourceCollectedTransactionId,
        status: input.status,
        memo: input.memo,
        reversesJournalEntryId: input.reversesJournalEntryId ?? null,
        correctsJournalEntryId: input.correctsJournalEntryId ?? null,
        correctionReason: input.correctionReason ?? null,
        createdByActorType: input.createdByActorType,
        createdByMembershipId: input.createdByMembershipId,
        lines: {
          create: input.lines
        }
      },
      include: confirmationJournalEntryItemInclude
    });

    return mapJournalEntryRecordToItem(record);
  }

  async markMatchedPlanItemConfirmed(
    matchedPlanItemId: string | null | undefined
  ): Promise<void> {
    if (!matchedPlanItemId) {
      return;
    }

    await this.tx.planItem.update({
      where: {
        id: matchedPlanItemId
      },
      data: {
        status: PlanItemStatus.CONFIRMED
      }
    });
  }

  async markMatchedLiabilityRepaymentPosted(
    matchedPlanItemId: string | null | undefined,
    journalEntryId: string
  ): Promise<number> {
    if (!matchedPlanItemId) {
      return 0;
    }

    const result = await this.tx.liabilityRepaymentSchedule.updateMany({
      where: {
        linkedPlanItemId: matchedPlanItemId,
        postedJournalEntryId: null
      },
      data: {
        status: LiabilityRepaymentScheduleStatus.POSTED,
        postedJournalEntryId: journalEntryId
      }
    });

    return result.count;
  }

  async findReversalTarget(
    scope: ConfirmationWorkspaceScope,
    importBatchId: string,
    rowNumber: number
  ) {
    const target = await this.tx.importedRow.findFirst({
      where: {
        batchId: importBatchId,
        rowNumber,
        batch: {
          tenantId: scope.tenantId,
          ledgerId: scope.ledgerId
        }
      },
      select: {
        id: true,
        createdCollectedTransaction: {
          select: {
            id: true,
            status: true,
            postedJournalEntry: {
              select: {
                id: true,
                entryNumber: true,
                status: true,
                lines: {
                  select: {
                    accountSubjectId: true,
                    fundingAccountId: true,
                    debitAmount: true,
                    creditAmount: true,
                    description: true
                  },
                  orderBy: {
                    lineNumber: 'asc'
                  }
                }
              }
            }
          }
        }
      }
    });

    return target
      ? {
          id: target.id,
          createdCollectedTransaction: target.createdCollectedTransaction
            ? {
                ...target.createdCollectedTransaction,
                postedJournalEntry: target.createdCollectedTransaction
                  .postedJournalEntry
                  ? {
                      ...target.createdCollectedTransaction.postedJournalEntry,
                      lines:
                        target.createdCollectedTransaction.postedJournalEntry.lines.map(
                          (line) => ({
                            ...line,
                            debitAmount: fromPrismaMoneyWon(line.debitAmount),
                            creditAmount: fromPrismaMoneyWon(line.creditAmount)
                          })
                        )
                    }
                  : null
              }
            : null
        }
      : null;
  }

  async updateJournalEntryStatusInWorkspace(input: {
    tenantId: string;
    ledgerId: string;
    journalEntryId: string;
    expectedStatuses: JournalEntryStatusValue[];
    nextStatus: JournalEntryStatusValue;
  }): Promise<number> {
    const result = await this.tx.journalEntry.updateMany({
      where: {
        id: input.journalEntryId,
        tenantId: input.tenantId,
        ledgerId: input.ledgerId,
        status: {
          in: input.expectedStatuses
        }
      },
      data: {
        status: input.nextStatus
      }
    });

    return result.count;
  }

  async findCurrentJournalEntryStatusInWorkspace(
    scope: ConfirmationWorkspaceScope,
    journalEntryId: string
  ): Promise<JournalEntryStatusValue | null> {
    const current = await this.tx.journalEntry.findFirst({
      where: {
        id: journalEntryId,
        tenantId: scope.tenantId,
        ledgerId: scope.ledgerId
      },
      select: {
        status: true
      }
    });

    return current?.status ?? null;
  }

  async updateCollectedTransactionStatusInWorkspace(input: {
    tenantId: string;
    ledgerId: string;
    collectedTransactionId: string;
    expectedStatuses: CollectedTransactionStatusValue[];
    nextStatus: CollectedTransactionStatusValue;
  }): Promise<number> {
    const result = await this.tx.collectedTransaction.updateMany({
      where: {
        id: input.collectedTransactionId,
        tenantId: input.tenantId,
        ledgerId: input.ledgerId,
        status: {
          in: input.expectedStatuses
        }
      },
      data: {
        status: input.nextStatus
      }
    });

    return result.count;
  }

  async findCurrentCollectedTransactionStatusInWorkspace(
    scope: ConfirmationWorkspaceScope,
    collectedTransactionId: string
  ): Promise<CollectedTransactionStatusValue | null> {
    const current = await this.tx.collectedTransaction.findFirst({
      where: {
        id: collectedTransactionId,
        tenantId: scope.tenantId,
        ledgerId: scope.ledgerId
      },
      select: {
        status: true
      }
    });

    return current?.status ?? null;
  }
}

function assertJournalWritePeriodClaimable(
  status: AccountingPeriodStatus
): void {
  if (
    status === AccountingPeriodStatus.OPEN ||
    status === AccountingPeriodStatus.IN_REVIEW
  ) {
    return;
  }

  throw new BadRequestException(
    '현재 운영 기간이 마감 중이거나 잠겨 있어 전표를 기록할 수 없습니다.'
  );
}
