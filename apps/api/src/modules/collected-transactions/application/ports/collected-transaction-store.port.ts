import type {
  CollectedTransactionItem,
  CollectedTransactionLiabilityRepaymentSource,
  CollectedTransactionPostingStatus,
  CollectedTransactionSourceKind,
  CollectedTransactionVehicleLogSource
} from '@personal-erp/contracts';
import type {
  FundingAccountDirection,
  PostingPolicyKey
} from '@personal-erp/contracts';

export type StoredCollectedTransaction = {
  id: string;
  businessDate: Date;
  title: string;
  type: CollectedTransactionItem['type'];
  ledgerTransactionTypeId: string;
  ledgerTransactionTypeName: string;
  postingPolicyKey: PostingPolicyKey;
  fundingAccountDirection: FundingAccountDirection | null;
  counterpartyFundingAccountId: string | null;
  amountWon: number;
  origin: CollectedTransactionSourceKind;
  status: CollectedTransactionPostingStatus;
  account: {
    name: string;
  };
  counterpartyAccount: {
    name: string;
  } | null;
  category: {
    name: string;
  } | null;
  postedJournalEntryId: string | null;
  postedJournalEntryNumber: string | null;
  matchedPlanItemId: string | null;
  matchedPlanItemTitle: string | null;
  sourceVehicleLog?: CollectedTransactionVehicleLogSource;
  sourceLiabilityRepayment?: CollectedTransactionLiabilityRepaymentSource;
};

export type StoredCollectedTransactionDetail = StoredCollectedTransaction & {
  fundingAccountId: string;
  categoryId: string | null;
  memo: string | null;
};

export type CollectedTransactionWorkspaceScope = {
  tenantId: string;
  ledgerId: string;
};

export type CreateCollectedTransactionRecord = {
  tenantId: string;
  ledgerId: string;
  periodId: string;
  title: string;
  type: CollectedTransactionItem['type'];
  amountWon: number;
  businessDate: Date;
  fundingAccountId: string;
  ledgerTransactionTypeId?: string;
  counterpartyFundingAccountId?: string;
  fundingAccountDirection?: FundingAccountDirection;
  categoryId?: string;
  memo?: string;
};

export type UpdateCollectedTransactionRecord = {
  id: string;
  periodId: string;
  title: string;
  type: CollectedTransactionItem['type'];
  amountWon: number;
  businessDate: Date;
  fundingAccountId: string;
  ledgerTransactionTypeId?: string;
  counterpartyFundingAccountId?: string;
  fundingAccountDirection?: FundingAccountDirection;
  categoryId?: string | null;
  memo?: string | null;
};

export abstract class CollectedTransactionStorePort {
  abstract findRecentInWorkspace(
    workspace: CollectedTransactionWorkspaceScope
  ): Promise<StoredCollectedTransaction[]>;

  abstract findByIdInWorkspace(
    workspace: CollectedTransactionWorkspaceScope,
    collectedTransactionId: string
  ): Promise<StoredCollectedTransactionDetail | null>;

  abstract createInWorkspace(
    record: CreateCollectedTransactionRecord
  ): Promise<StoredCollectedTransaction>;

  abstract updateInWorkspace(
    workspace: CollectedTransactionWorkspaceScope,
    record: UpdateCollectedTransactionRecord
  ): Promise<StoredCollectedTransaction>;

  abstract deleteInWorkspace(
    workspace: CollectedTransactionWorkspaceScope,
    collectedTransactionId: string
  ): Promise<boolean>;
}
