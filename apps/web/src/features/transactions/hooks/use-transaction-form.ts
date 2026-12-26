'use client';

import { invalidateWorkspaceQueries } from '@/shared/api/invalidate-workspace-queries';
import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AccountingPeriodItem,
  CollectedTransactionDetailItem,
  CollectedTransactionItem,
  CreateCollectedTransactionRequest
} from '@personal-erp/contracts';
import { useForm } from 'react-hook-form';
import {
  findAccountingPeriodForDate,
  readLatestCollectingAccountingPeriods,
  resolvePreferredAccountingPeriod
} from '@/features/accounting-periods/model/accounting-period-selection';
import {
  categoriesManagementQueryKey,
  categoriesQueryKey,
  fundingAccountsManagementQueryKey,
  fundingAccountsQueryKey,
  getCategories,
  getFundingAccounts,
  getLedgerTransactionTypes,
  getReferenceDataReadiness,
  ledgerTransactionTypesQueryKey,
  referenceDataReadinessQueryKey
} from '@/features/reference-data/api/reference-data.api';
import { buildErrorFeedback } from '@/shared/api/fetch-json';
import { webRuntime } from '@/shared/config/env';
import { useAppNotification } from '@/shared/providers/notification-provider';
import type { FeedbackAlertValue } from '@/shared/ui/feedback-alert';
import { resolveStatusLabel } from '@/shared/ui/status-chip';
import {
  buildCollectedTransactionFallbackItem,
  collectedTransactionsQueryKey,
  createCollectedTransaction,
  mergeCollectedTransactionItem,
  updateCollectedTransaction
} from '../api/transactions.api';
import { resolveManualCollectedTransactionPostingStatus } from '../model/transaction-workflow';
import {
  buildPostingDimensionPayload,
  buildTransactionUpdate,
  mapDetailToFormInput,
  resolveTransferOptions
} from '../model/transaction-form.mapper';
import {
  resolveInitialBusinessDate,
  transactionSchema,
  type TransactionFormInput
} from '../model/transaction-form.schema';

export type TransactionFormMode = 'create' | 'edit';

type SubmitFeedback = FeedbackAlertValue;

type SaveTransactionMutationInput = {
  mode: TransactionFormMode;
  collectedTransactionId?: string;
  payload: CreateCollectedTransactionRequest;
  fallback: CollectedTransactionItem;
};

export function useTransactionForm(input: {
  currentPeriod: AccountingPeriodItem | null;
  accountingPeriods: AccountingPeriodItem[];
  mode: TransactionFormMode;
  initialTransaction: CollectedTransactionDetailItem | null;
  onCompleted?: (
    transaction: CollectedTransactionItem,
    mode: TransactionFormMode
  ) => void;
}) {
  const queryClient = useQueryClient();
  const { notifySuccess } = useAppNotification();
  const [feedback, setFeedback] = React.useState<SubmitFeedback>(null);
  const collectingPeriods = React.useMemo(
    () => readLatestCollectingAccountingPeriods(input.accountingPeriods),
    [input.accountingPeriods]
  );
  const preferredPeriod = React.useMemo(
    () =>
      resolvePreferredAccountingPeriod(input.currentPeriod, collectingPeriods),
    [collectingPeriods, input.currentPeriod]
  );
  const includeInactiveCategories =
    input.mode === 'edit' && Boolean(input.initialTransaction?.categoryId);
  const includeInactiveFundingAccounts =
    input.mode === 'edit' &&
    Boolean(input.initialTransaction?.fundingAccountId);
  const { data: fundingAccounts = [], error: fundingAccountsError } = useQuery({
    queryKey: includeInactiveFundingAccounts
      ? fundingAccountsManagementQueryKey
      : fundingAccountsQueryKey,
    queryFn: () =>
      getFundingAccounts({ includeInactive: includeInactiveFundingAccounts })
  });
  const { data: categories = [], error: categoriesError } = useQuery({
    queryKey: includeInactiveCategories
      ? categoriesManagementQueryKey
      : categoriesQueryKey,
    queryFn: () => getCategories({ includeInactive: includeInactiveCategories })
  });
  const referenceDataReadinessQuery = useQuery({
    queryKey: referenceDataReadinessQueryKey,
    queryFn: getReferenceDataReadiness
  });
  const form = useForm<TransactionFormInput>({
    resolver: zodResolver(transactionSchema),
    defaultValues: {
      title: '',
      amountWon: 0,
      businessDate: resolveInitialBusinessDate(preferredPeriod),
      type: 'EXPENSE',
      ledgerTransactionTypeId: '',
      accountId: '',
      counterpartyFundingAccountId: '',
      fundingAccountDirection: '',
      categoryId: '',
      memo: ''
    }
  });
  const selectedType = form.watch('type');
  const transferTypesQuery = useQuery({
    queryKey: ledgerTransactionTypesQueryKey,
    queryFn: getLedgerTransactionTypes,
    enabled: selectedType === 'TRANSFER'
  });
  const selectedFundingAccountId = form.watch('accountId');
  const selectedLedgerTransactionTypeId = form.watch('ledgerTransactionTypeId');
  const selectedCounterpartyFundingAccountId = form.watch(
    'counterpartyFundingAccountId'
  );
  const selectedFundingAccountDirection = form.watch('fundingAccountDirection');
  const selectedCategoryId = form.watch('categoryId');
  const eligibleAccounts = React.useMemo(
    () =>
      fundingAccounts.filter(
        (fundingAccount) =>
          fundingAccount.status === 'ACTIVE' ||
          fundingAccount.id === input.initialTransaction?.fundingAccountId ||
          fundingAccount.id ===
            input.initialTransaction?.counterpartyFundingAccountId
      ),
    [fundingAccounts, input.initialTransaction]
  );
  const transfer = React.useMemo(
    () =>
      selectedType === 'TRANSFER'
        ? resolveTransferOptions(
            transferTypesQuery.data ?? [],
            eligibleAccounts,
            {
              accountId: selectedFundingAccountId,
              ledgerTransactionTypeId: selectedLedgerTransactionTypeId
            }
          )
        : null,
    [
      eligibleAccounts,
      selectedType,
      selectedFundingAccountId,
      selectedLedgerTransactionTypeId,
      transferTypesQuery.data
    ]
  );
  const availableFundingAccounts =
    transfer?.primaryAccounts ?? eligibleAccounts;
  const filteredCategories = React.useMemo(
    () =>
      categories.filter(
        (category) =>
          category.kind === selectedType &&
          (category.isActive || category.id === selectedCategoryId)
      ),
    [categories, selectedCategoryId, selectedType]
  );
  const predictedStatus = React.useMemo(() => {
    const postingDimensions = buildPostingDimensionPayload(
      {
        type: selectedType,
        accountId: selectedFundingAccountId,
        ledgerTransactionTypeId: selectedLedgerTransactionTypeId,
        counterpartyFundingAccountId: selectedCounterpartyFundingAccountId,
        fundingAccountDirection:
          transfer?.fixedDirection ?? selectedFundingAccountDirection
      },
      input.initialTransaction
    );

    return resolveManualCollectedTransactionPostingStatus({
      type: selectedType,
      categoryId: selectedCategoryId,
      counterpartyFundingAccountId:
        postingDimensions.counterpartyFundingAccountId,
      fundingAccountDirection: postingDimensions.fundingAccountDirection
    });
  }, [
    input.initialTransaction,
    selectedCategoryId,
    selectedCounterpartyFundingAccountId,
    selectedFundingAccountDirection,
    selectedFundingAccountId,
    selectedLedgerTransactionTypeId,
    transfer,
    selectedType
  ]);

  const mutation = useMutation({
    mutationFn: ({
      mode,
      collectedTransactionId,
      payload,
      fallback
    }: SaveTransactionMutationInput) => {
      if (mode === 'edit' && collectedTransactionId) {
        return updateCollectedTransaction(
          collectedTransactionId,
          buildTransactionUpdate(payload),
          fallback
        );
      }

      return createCollectedTransaction(payload, fallback);
    },
    onSuccess: async (saved) => {
      queryClient.setQueryData<CollectedTransactionItem[]>(
        collectedTransactionsQueryKey,
        (current) => mergeCollectedTransactionItem(current, saved)
      );

      if (!webRuntime.demoFallbackEnabled) {
        await invalidateWorkspaceQueries(queryClient, 'transactions');
      }
    }
  });

  React.useEffect(() => {
    const firstFundingAccount = availableFundingAccounts[0];
    if (!form.getValues('accountId') && firstFundingAccount) {
      form.setValue('accountId', firstFundingAccount.id, {
        shouldValidate: true
      });
    }
  }, [availableFundingAccounts, form]);

  React.useEffect(() => {
    setFeedback(null);

    if (input.mode === 'edit' && input.initialTransaction) {
      form.reset(mapDetailToFormInput(input.initialTransaction));
      return;
    }

    form.reset({
      title: '',
      amountWon: 0,
      businessDate: resolveInitialBusinessDate(preferredPeriod),
      type: 'EXPENSE',
      ledgerTransactionTypeId: '',
      accountId: '',
      counterpartyFundingAccountId: '',
      fundingAccountDirection: '',
      categoryId: '',
      memo: ''
    });
  }, [form, input.initialTransaction, input.mode, preferredPeriod]);

  React.useEffect(() => {
    const nextValue = resolveInitialBusinessDate(preferredPeriod);
    const currentValue = form.getValues('businessDate');
    const matchedPeriod = currentValue
      ? findAccountingPeriodForDate(collectingPeriods, currentValue)
      : null;

    if (!currentValue || !matchedPeriod) {
      form.setValue('businessDate', nextValue, { shouldValidate: true });
    }
  }, [collectingPeriods, form, preferredPeriod]);

  const referenceError =
    fundingAccountsError ??
    (transfer ? transferTypesQuery.error : categoriesError);
  const canSaveInPeriod = collectingPeriods.length > 0;
  const isBusy =
    mutation.isPending ||
    form.formState.isSubmitting ||
    availableFundingAccounts.length === 0 ||
    (transfer !== null && !transfer.type) ||
    Boolean(referenceError) ||
    !canSaveInPeriod ||
    (input.mode === 'edit' && !input.initialTransaction);

  async function submit(values: TransactionFormInput) {
    setFeedback(null);

    if (collectingPeriods.length === 0) {
      setFeedback({
        severity: 'error',
        message:
          '현재 열린 운영 기간이 없어 수집 거래를 저장할 수 없습니다. 먼저 월 운영을 시작해 주세요.'
      });
      return;
    }

    if (input.mode === 'edit' && !input.initialTransaction) {
      setFeedback({
        severity: 'error',
        message: '수정할 수집 거래 상세 정보를 아직 불러오지 못했습니다.'
      });
      return;
    }

    if (!findAccountingPeriodForDate(collectingPeriods, values.businessDate)) {
      setFeedback({
        severity: 'error',
        message: '거래 일자는 최신 진행월 범위 안에 있어야 합니다.'
      });
      return;
    }

    const selectedFundingAccount = availableFundingAccounts.find(
      (fundingAccount) => fundingAccount.id === values.accountId
    );
    if (!selectedFundingAccount) {
      setFeedback({
        severity: 'error',
        message: '수집 거래를 저장하기 전에 자금수단을 선택해 주세요.'
      });
      return;
    }

    if (
      values.type === 'TRANSFER' &&
      (!transfer?.type ||
        (values.counterpartyFundingAccountId &&
          !transfer.counterparties.some(
            (account) => account.id === values.counterpartyFundingAccountId
          )))
    ) {
      setFeedback({
        severity: 'error',
        message: '이체 유형과 상대 자금수단의 조합을 확인해 주세요.'
      });
      return;
    }
    const selectedCategory = filteredCategories.find(
      (category) => category.id === values.categoryId
    );
    const payload: CreateCollectedTransactionRequest = {
      title: values.title.trim(),
      type: values.type,
      amountWon: values.amountWon,
      businessDate: values.businessDate,
      fundingAccountId: values.accountId,
      ...buildPostingDimensionPayload(
        {
          ...values,
          ledgerTransactionTypeId:
            transfer?.type?.id ?? values.ledgerTransactionTypeId,
          fundingAccountDirection:
            transfer?.fixedDirection ?? values.fundingAccountDirection
        },
        input.initialTransaction
      ),
      categoryId: transfer ? undefined : values.categoryId || undefined,
      memo: values.memo.trim() || undefined
    };

    try {
      const saved = await mutation.mutateAsync({
        mode: input.mode,
        collectedTransactionId: input.initialTransaction?.id,
        payload,
        fallback: buildCollectedTransactionFallbackItem(payload, {
          id: input.initialTransaction?.id,
          fundingAccountName: selectedFundingAccount.name,
          categoryName: selectedCategory?.name,
          sourceKind: input.initialTransaction?.sourceKind,
          postingStatus: input.initialTransaction?.postingStatus,
          postedJournalEntryId: input.initialTransaction?.postedJournalEntryId,
          postedJournalEntryNumber:
            input.initialTransaction?.postedJournalEntryNumber
        })
      });

      if (input.onCompleted) {
        input.onCompleted(saved, input.mode);
        return;
      }

      if (input.mode === 'create') {
        form.reset({
          title: '',
          amountWon: 0,
          businessDate: resolveInitialBusinessDate(preferredPeriod),
          type: values.type,
          ledgerTransactionTypeId: values.ledgerTransactionTypeId,
          accountId: values.accountId,
          counterpartyFundingAccountId: values.counterpartyFundingAccountId,
          fundingAccountDirection: values.fundingAccountDirection,
          categoryId: '',
          memo: ''
        });
      }

      notifySuccess(
        input.mode === 'edit'
          ? `수집 거래를 수정했고 ${resolveStatusLabel(saved.postingStatus)} 상태로 반영했습니다.`
          : `수집 거래를 등록했고 ${resolveStatusLabel(saved.postingStatus)} 상태로 반영했습니다.`
      );
    } catch (error) {
      setFeedback(
        buildErrorFeedback(
          error,
          input.mode === 'edit'
            ? '수집 거래를 수정하지 못했습니다.'
            : '수집 거래를 등록하지 못했습니다.'
        )
      );
    }
  }

  return {
    availableFundingAccounts,
    collectingPeriods,
    currentPeriod: input.currentPeriod,
    feedback,
    filteredCategories,
    form,
    isBusy,
    mode: input.mode,
    mutationPending: mutation.isPending,
    predictedStatus,
    preferredPeriod,
    referenceDataReadinessQuery,
    referenceError,
    selectedType,
    setFeedback,
    submit,
    transfer,
    submitLabel: input.mode === 'edit' ? '수집 거래 수정' : '수집 거래 등록'
  };
}
