'use client';

import { Button, Grid, MenuItem, TextField } from '@mui/material';
import type {
  AccountingPeriodItem,
  CategoryItem,
  FundingAccountItem
} from '@personal-erp/contracts';
import { Controller, type UseFormReturn } from 'react-hook-form';
import {
  FeedbackAlert,
  type FeedbackAlertValue
} from '@/shared/ui/feedback-alert';
import { appLayout } from '@/shared/ui/layout-metrics';
import type { TransactionFormInput } from '../model/transaction-form.schema';
import {
  readFundingAccountOptionLabel,
  type resolveTransferOptions
} from '../model/transaction-form.mapper';

export function TransactionFormFields({
  currentPeriod,
  hasCollectingPeriod,
  hasMultipleCollectingPeriods,
  form,
  availableFundingAccounts,
  filteredCategories,
  transfer,
  feedback,
  includeReversalTypeOption,
  isBusy,
  submitLabel
}: {
  currentPeriod: AccountingPeriodItem | null;
  hasCollectingPeriod: boolean;
  hasMultipleCollectingPeriods: boolean;
  form: UseFormReturn<TransactionFormInput>;
  availableFundingAccounts: FundingAccountItem[];
  filteredCategories: CategoryItem[];
  transfer: ReturnType<typeof resolveTransferOptions> | null;
  feedback: FeedbackAlertValue;
  includeReversalTypeOption: boolean;
  isBusy: boolean;
  submitLabel: string;
}) {
  function clearTransferPair() {
    form.setValue('counterpartyFundingAccountId', '');
    form.setValue('fundingAccountDirection', '');
  }

  return (
    <>
      <Grid container spacing={appLayout.fieldGap}>
        <Grid size={{ xs: 12, md: 6 }}>
          <TextField
            label="적요"
            error={Boolean(form.formState.errors.title)}
            helperText={form.formState.errors.title?.message}
            {...form.register('title')}
          />
        </Grid>
        <Grid size={{ xs: 12, md: 3 }}>
          <TextField
            label="금액 (원)"
            type="number"
            error={Boolean(form.formState.errors.amountWon)}
            helperText={form.formState.errors.amountWon?.message}
            {...form.register('amountWon')}
          />
        </Grid>
        <Grid size={{ xs: 12, md: 3 }}>
          <TextField
            label="거래일"
            type="date"
            disabled={!hasCollectingPeriod}
            error={Boolean(form.formState.errors.businessDate)}
            helperText={
              form.formState.errors.businessDate?.message ??
              (hasMultipleCollectingPeriods
                ? '최신 진행월 범위 안에서만 선택할 수 있습니다.'
                : currentPeriod
                  ? `${currentPeriod.monthLabel} 최신 진행월 범위 안에서만 선택할 수 있습니다.`
                  : '현재 열린 운영 기간이 없습니다.')
            }
            {...form.register('businessDate')}
          />
        </Grid>
        <Grid size={{ xs: 12, md: 4 }}>
          <Controller
            control={form.control}
            name="type"
            render={({ field }) => (
              <TextField
                select
                label="거래 성격"
                disabled={!hasCollectingPeriod}
                error={Boolean(form.formState.errors.type)}
                helperText={form.formState.errors.type?.message}
                name={field.name}
                value={field.value ?? 'EXPENSE'}
                onBlur={field.onBlur}
                onChange={(event) => {
                  form.setValue('categoryId', '');
                  form.setValue('ledgerTransactionTypeId', '');
                  clearTransferPair();
                  field.onChange(event);
                }}
                inputRef={field.ref}
              >
                <MenuItem value="EXPENSE">지출</MenuItem>
                <MenuItem value="INCOME">수입</MenuItem>
                <MenuItem value="TRANSFER">이체</MenuItem>
                {includeReversalTypeOption ? (
                  <MenuItem value="REVERSAL">승인취소</MenuItem>
                ) : null}
              </TextField>
            )}
          />
        </Grid>
        {transfer ? (
          <Grid size={{ xs: 12, md: 4 }}>
            <Controller
              control={form.control}
              name="ledgerTransactionTypeId"
              render={({ field }) => (
                <TextField
                  select
                  label="이체 유형"
                  disabled={!hasCollectingPeriod || !transfer.types.length}
                  value={transfer.type?.id ?? ''}
                  onBlur={field.onBlur}
                  onChange={(event) => {
                    clearTransferPair();
                    field.onChange(event);
                  }}
                  name={field.name}
                  inputRef={field.ref}
                  helperText={
                    !transfer.types.length
                      ? '사용할 수 있는 이체 유형을 확인해 주세요.'
                      : transfer.type?.postingPolicyKey === 'CARD_PAYMENT'
                        ? '카드와 결제 계좌를 한 쌍으로 선택해 주세요.'
                        : '은행 또는 현금 자금수단 사이의 이체입니다.'
                  }
                >
                  {transfer.types.map((type) => (
                    <MenuItem key={type.id} value={type.id}>
                      {type.name}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            />
          </Grid>
        ) : null}
        <Grid size={{ xs: 12, md: 4 }}>
          <Controller
            control={form.control}
            name="accountId"
            render={({ field }) => (
              <TextField
                select
                label="자금수단"
                disabled={
                  !hasCollectingPeriod || availableFundingAccounts.length === 0
                }
                error={Boolean(form.formState.errors.accountId)}
                helperText={
                  form.formState.errors.accountId?.message ??
                  (availableFundingAccounts.length === 0
                    ? '사용할 수 있는 자금수단이 아직 없습니다.'
                    : ' ')
                }
                name={field.name}
                value={
                  availableFundingAccounts.some(
                    (account) => account.id === field.value
                  )
                    ? field.value
                    : ''
                }
                onBlur={field.onBlur}
                onChange={(event) => {
                  clearTransferPair();
                  form.setValue(
                    'ledgerTransactionTypeId',
                    transfer?.type?.id ?? ''
                  );
                  field.onChange(event);
                }}
                inputRef={field.ref}
              >
                {availableFundingAccounts.map((fundingAccount) => (
                  <MenuItem key={fundingAccount.id} value={fundingAccount.id}>
                    {readFundingAccountOptionLabel(fundingAccount)}
                  </MenuItem>
                ))}
              </TextField>
            )}
          />
        </Grid>
        {transfer ? (
          <>
            <Grid size={{ xs: 12, md: 6 }}>
              <Controller
                control={form.control}
                name="counterpartyFundingAccountId"
                render={({ field }) => (
                  <TextField
                    select
                    label="상대 자금수단"
                    disabled={
                      !hasCollectingPeriod || !transfer.counterparties.length
                    }
                    value={
                      transfer.counterparties.some(
                        (account) => account.id === field.value
                      )
                        ? field.value
                        : ''
                    }
                    name={field.name}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    inputRef={field.ref}
                    helperText={
                      transfer.counterparties.length
                        ? '상대 자금수단과 방향을 지정하면 전표를 확정할 수 있습니다.'
                        : '이체 유형과 기준 자금수단에 맞는 상대 자금수단이 없습니다.'
                    }
                  >
                    <MenuItem value="">미지정</MenuItem>
                    {transfer.counterparties.map((account) => (
                      <MenuItem key={account.id} value={account.id}>
                        {readFundingAccountOptionLabel(account)}
                      </MenuItem>
                    ))}
                  </TextField>
                )}
              />
            </Grid>
            <Grid size={{ xs: 12, md: 6 }}>
              <Controller
                control={form.control}
                name="fundingAccountDirection"
                render={({ field }) => (
                  <TextField
                    select
                    label="자금수단 기준 방향"
                    disabled={
                      !hasCollectingPeriod || Boolean(transfer.fixedDirection)
                    }
                    value={transfer.fixedDirection ?? field.value}
                    name={field.name}
                    onBlur={field.onBlur}
                    onChange={field.onChange}
                    inputRef={field.ref}
                    helperText={
                      transfer.fixedDirection
                        ? '카드대금은 결제 계좌에서 출금되어 카드로 입금됩니다.'
                        : '방향을 비워 두면 검토 상태로 저장됩니다.'
                    }
                  >
                    <MenuItem value="">미지정</MenuItem>
                    <MenuItem value="OUTFLOW">
                      출금 (상대 자금수단으로 보냄)
                    </MenuItem>
                    <MenuItem value="INFLOW">
                      입금 (상대 자금수단에서 받음)
                    </MenuItem>
                  </TextField>
                )}
              />
            </Grid>
          </>
        ) : (
          <Grid size={{ xs: 12, md: 4 }}>
            <Controller
              control={form.control}
              name="categoryId"
              render={({ field }) => (
                <TextField
                  select
                  label="카테고리"
                  disabled={
                    !hasCollectingPeriod || filteredCategories.length === 0
                  }
                  helperText={
                    filteredCategories.length === 0
                      ? '선택한 거래 유형에 맞는 카테고리가 없으면 비워 둘 수 있습니다.'
                      : '손익 거래는 카테고리를 지정하면 전표를 확정할 수 있습니다.'
                  }
                  name={field.name}
                  value={field.value ?? ''}
                  onBlur={field.onBlur}
                  onChange={field.onChange}
                  inputRef={field.ref}
                >
                  <MenuItem value="">카테고리 없음</MenuItem>
                  {filteredCategories.map((category) => (
                    <MenuItem key={category.id} value={category.id}>
                      {category.name}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            />
          </Grid>
        )}
        <Grid size={{ xs: 12 }}>
          <TextField
            label="메모"
            multiline
            minRows={3}
            error={Boolean(form.formState.errors.memo)}
            helperText={form.formState.errors.memo?.message ?? '선택 사항'}
            {...form.register('memo')}
          />
        </Grid>
      </Grid>
      <FeedbackAlert feedback={feedback} />
      <Button
        type="submit"
        variant="contained"
        disabled={isBusy}
        sx={{ alignSelf: 'flex-start' }}
      >
        {submitLabel}
      </Button>
    </>
  );
}
