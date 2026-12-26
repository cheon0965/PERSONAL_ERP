import { ApplicationService } from '../../../../common/application/application-service.decorator';
import { validationError } from '../../../../common/application/errors/app-error';

import type {
  CollectedTransactionItem,
  UpdateCollectedTransactionRequest
} from '@personal-erp/contracts';
import {
  MissingOwnedCollectedTransactionReferenceError,
  resolveMissingOwnedCollectedTransactionReference
} from '../../domain/collected-transaction-policy';
import { assertCollectedTransactionCanBeUpdated } from '../../domain/collected-transaction-transition.policy';
import { mapCollectedTransactionToItem } from '../collected-transaction-item.mapper';
import type { ReferenceOwnershipPort } from '../ports/reference-ownership.port';
import type { CollectedTransactionStorePort } from '../ports/collected-transaction-store.port';

type UpdateCollectedTransactionCommand = UpdateCollectedTransactionRequest & {
  collectedTransactionId: string;
  tenantId: string;
  ledgerId: string;
  periodId: string;
};

@ApplicationService()
export class UpdateCollectedTransactionUseCase {
  constructor(
    private readonly collectedTransactionStore: CollectedTransactionStorePort,
    private readonly referenceOwnership: ReferenceOwnershipPort
  ) {}

  async execute(
    command: UpdateCollectedTransactionCommand
  ): Promise<CollectedTransactionItem | null> {
    const existing = await this.collectedTransactionStore.findByIdInWorkspace(
      {
        tenantId: command.tenantId,
        ledgerId: command.ledgerId
      },
      command.collectedTransactionId
    );

    if (!existing) {
      return null;
    }

    if (command.type === 'REVERSAL' && existing.origin !== 'IMPORT') {
      throw validationError(
        '승인취소 거래는 업로드 배치에서 생성된 거래에만 적용할 수 있습니다.'
      );
    }

    assertCollectedTransactionCanBeUpdated({
      postingStatus: existing.status,
      postedJournalEntryId: existing.postedJournalEntryId
    });

    const sameSource =
      command.type === existing.type &&
      command.fundingAccountId === existing.fundingAccountId &&
      (command.ledgerTransactionTypeId === undefined ||
        command.ledgerTransactionTypeId === existing.ledgerTransactionTypeId);
    const categoryId =
      command.categoryId === undefined
        ? existing.categoryId
        : command.categoryId;
    const [fundingAccountExists, categoryExists] = await Promise.all([
      this.referenceOwnership.fundingAccountExistsInWorkspace(
        command.tenantId,
        command.ledgerId,
        command.fundingAccountId
      ),
      this.referenceOwnership.categoryExistsInWorkspace(
        command.tenantId,
        command.ledgerId,
        categoryId ?? undefined
      )
    ]);

    const missingReference = resolveMissingOwnedCollectedTransactionReference({
      fundingAccountExists,
      categoryExists
    });

    if (missingReference) {
      throw new MissingOwnedCollectedTransactionReferenceError(
        missingReference
      );
    }

    const updated = await this.collectedTransactionStore.updateInWorkspace(
      {
        tenantId: command.tenantId,
        ledgerId: command.ledgerId
      },
      {
        id: command.collectedTransactionId,
        periodId: command.periodId,
        title: command.title,
        type: command.type,
        amountWon: command.amountWon,
        businessDate: new Date(command.businessDate),
        fundingAccountId: command.fundingAccountId,
        ledgerTransactionTypeId:
          command.ledgerTransactionTypeId ??
          (sameSource ? existing.ledgerTransactionTypeId : undefined),
        counterpartyFundingAccountId:
          command.counterpartyFundingAccountId === undefined && sameSource
            ? (existing.counterpartyFundingAccountId ?? undefined)
            : (command.counterpartyFundingAccountId ?? undefined),
        fundingAccountDirection:
          command.fundingAccountDirection === undefined && sameSource
            ? (existing.fundingAccountDirection ?? undefined)
            : (command.fundingAccountDirection ?? undefined),
        categoryId,
        memo: command.memo
      }
    );

    return mapCollectedTransactionToItem(updated);
  }
}
