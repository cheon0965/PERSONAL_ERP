'use client';

import { useWorkspaceAccess } from '@/shared/auth/auth-provider';
import type { Route } from 'next';
import Link from 'next/link';
import {
  Box,
  Button,
  Divider,
  MenuItem,
  Stack,
  TextField,
  Typography
} from '@mui/material';
import type {
  AccountingPeriodItem,
  JournalEntryItem
} from '@personal-erp/contracts';
import type { GridColDef, GridRowSelectionModel } from '@mui/x-data-grid';
import { DataTableCard } from '@/shared/ui/data-table-card';
import { formatDate, formatWon } from '@/shared/lib/format';
import { appLayout } from '@/shared/ui/layout-metrics';
import { ResponsiveFilterPanel } from '@/shared/ui/responsive-filter-panel';
import { SectionCard } from '@/shared/ui/section-card';
import { StatusChip } from '@/shared/ui/status-chip';
import { readJournalAdjustmentEligibility } from '../model/journal-entry-adjustment-eligibility';

export type JournalEntriesTableFilters = {
  keyword: string;
  status: string;
  sourceKind: string;
  dateFrom: string;
  dateTo: string;
};

export type JournalEntriesTableFilterOptions = {
  statuses: string[];
  sourceKinds: string[];
};

export function buildJournalEntryColumns({
  selectedEntryId
}: {
  selectedEntryId?: string | null;
}): GridColDef<JournalEntryItem>[] {
  return [
    {
      field: 'entryNumber',
      headerName: '전표번호',
      flex: 1,
      minWidth: 130,
      renderCell: (params) => (
        <Button
          size="small"
          component={Link}
          href={`/journal-entries/${params.row.id}` as Route}
        >
          {params.row.entryNumber}
        </Button>
      )
    },
    {
      field: 'entryDate',
      headerName: '전표일',
      flex: 0.9,
      minWidth: 110,
      valueFormatter: (value) => formatDate(String(value))
    },
    {
      field: 'status',
      headerName: '상태',
      flex: 0.8,
      minWidth: 110,
      renderCell: (params) => <StatusChip label={String(params.value)} />
    },
    {
      field: 'sourceKind',
      headerName: '출처',
      flex: 1,
      minWidth: 130,
      valueGetter: (_value, row) => readJournalEntrySourceKindLabel(row)
    },
    {
      field: 'sourceCollectedTransactionTitle',
      headerName: '원본 거래',
      flex: 1.4,
      minWidth: 180,
      valueGetter: (_value, row) => row.sourceCollectedTransactionTitle ?? '-'
    },
    {
      field: 'lines',
      headerName: '라인',
      flex: 0.7,
      minWidth: 90,
      sortable: false,
      valueGetter: (_value, row) => `${row.lines.length}건`
    },
    {
      field: 'totalAmount',
      headerName: '금액',
      flex: 0.9,
      minWidth: 120,
      valueGetter: (_value, row) => readJournalEntryTotalAmount(row),
      valueFormatter: (value) => formatWon(Number(value))
    },
    {
      field: 'actions',
      headerName: '동작',
      flex: 0.8,
      minWidth: 110,
      sortable: false,
      filterable: false,
      renderCell: (params) =>
        params.row.id === selectedEntryId ? (
          <Typography variant="caption" color="text.secondary">
            선택됨
          </Typography>
        ) : (
          <Button
            size="small"
            variant="outlined"
            component={Link}
            href={
              `/journal-entries?entryId=${encodeURIComponent(
                params.row.id
              )}` as Route
            }
            sx={{ whiteSpace: 'nowrap' }}
          >
            선택
          </Button>
        )
    }
  ];
}

export function JournalEntriesWorkspace({
  adjustmentPeriod,
  entries,
  isDetailLayout,
  isSplitLayout,
  selectedEntry,
  journalEntryColumns,
  filters,
  filterOptions,
  totalCount,
  onFiltersChange,
  onSelectReverse,
  onSelectCorrect
}: {
  adjustmentPeriod: AccountingPeriodItem | null;
  entries: JournalEntryItem[];
  isDetailLayout: boolean;
  isSplitLayout: boolean;
  selectedEntry: JournalEntryItem | null;
  journalEntryColumns: GridColDef<JournalEntryItem>[];
  filters: JournalEntriesTableFilters;
  filterOptions: JournalEntriesTableFilterOptions;
  totalCount: number;
  onFiltersChange: (filters: JournalEntriesTableFilters) => void;
  onSelectReverse: (entry: JournalEntryItem) => void;
  onSelectCorrect: (entry: JournalEntryItem) => void;
}) {
  const rowSelectionModel = selectedEntry
    ? ({
        type: 'include',
        ids: new Set([selectedEntry.id])
      } satisfies GridRowSelectionModel)
    : undefined;

  if (totalCount === 0) {
    return (
      <SectionCard
        title="최근 전표가 없습니다"
        description="수집 거래를 전표로 확정하면 이 화면에서 최근 전표와 라인을 바로 확인할 수 있습니다."
      >
        <Stack spacing={1.5}>
          <Typography variant="body2" color="text.secondary">
            아직 확정된 전표가 없습니다. 수집 거래 화면에서 전표 준비 상태의
            거래를 선택해 전표 확정을 진행해 주세요.
          </Typography>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            useFlexGap
            flexWrap="wrap"
          >
            <Button component={Link} href="/transactions" variant="contained">
              수집 거래 보기
            </Button>
            <Button component={Link} href="/periods" variant="outlined">
              운영 월 보기
            </Button>
          </Stack>
        </Stack>
      </SectionCard>
    );
  }

  if (isDetailLayout) {
    return selectedEntry ? (
      <Stack spacing={appLayout.sectionGap}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1}
          useFlexGap
          flexWrap="wrap"
        >
          <Button component={Link} href="/journal-entries" variant="outlined">
            전표 목록으로
          </Button>
          {selectedEntry.sourceCollectedTransactionId ? (
            <Button
              component={Link}
              href={
                `/transactions?transactionId=${selectedEntry.sourceCollectedTransactionId}` as Route
              }
              variant="text"
            >
              원본 거래 보기
            </Button>
          ) : null}
        </Stack>
        <JournalEntryDetailCard
          entry={selectedEntry}
          adjustmentPeriod={adjustmentPeriod}
          onReverse={() => onSelectReverse(selectedEntry)}
          onCorrect={() => onSelectCorrect(selectedEntry)}
        />
      </Stack>
    ) : (
      <SectionCard
        title="선택한 전표를 찾지 못했습니다"
        description="전표가 삭제되었거나 현재 목록에 없는 경우일 수 있습니다."
      >
        <Stack spacing={1.5}>
          <Typography variant="body2" color="text.secondary">
            최신 전표 목록으로 돌아가서 다시 선택해 주세요.
          </Typography>
          <Button component={Link} href="/journal-entries" variant="contained">
            전표 목록 보기
          </Button>
        </Stack>
      </SectionCard>
    );
  }

  return (
    <Stack spacing={appLayout.sectionGap}>
      <DataTableCard
        title="전표 목록"
        description={
          isSplitLayout
            ? '동작 컬럼에서 전표를 선택하면 아래에서 상세 라인, 조정 흐름, 후속 조정 작업을 확인할 수 있습니다.'
            : '전표번호를 누르면 전용 상세 화면으로 이동하고, 동작 컬럼의 선택 버튼으로 이 화면에서 상세 패널을 엽니다.'
        }
        toolbar={
          <JournalEntriesTableToolbar
            filters={filters}
            filterOptions={filterOptions}
            onFiltersChange={onFiltersChange}
          />
        }
        rows={entries}
        columns={journalEntryColumns}
        rowSelectionModel={rowSelectionModel}
        height={420}
      />

      {isSplitLayout && selectedEntry ? (
        <JournalEntryDetailCard
          entry={selectedEntry}
          adjustmentPeriod={adjustmentPeriod}
          onReverse={() => onSelectReverse(selectedEntry)}
          onCorrect={() => onSelectCorrect(selectedEntry)}
        />
      ) : null}
    </Stack>
  );
}

function JournalEntriesTableToolbar({
  filters,
  filterOptions,
  onFiltersChange
}: {
  filters: JournalEntriesTableFilters;
  filterOptions: JournalEntriesTableFilterOptions;
  onFiltersChange: (filters: JournalEntriesTableFilters) => void;
}) {
  const hasActiveFilter = Object.values(filters).some((value) => value !== '');
  const activeFilterLabels = [
    filters.keyword.trim() ? `검색: ${filters.keyword.trim()}` : null,
    filters.status ? `상태: ${filters.status}` : null,
    filters.sourceKind
      ? `출처: ${readJournalEntrySourceKindLabel(filters.sourceKind)}`
      : null,
    filters.dateFrom ? `시작일: ${filters.dateFrom}` : null,
    filters.dateTo ? `종료일: ${filters.dateTo}` : null
  ].filter((label): label is string => Boolean(label));
  const clearFilters = () =>
    onFiltersChange({
      keyword: '',
      status: '',
      sourceKind: '',
      dateFrom: '',
      dateTo: ''
    });

  return (
    <Stack spacing={1.25}>
      <ResponsiveFilterPanel
        title="전표 조회조건"
        activeFilterCount={activeFilterLabels.length}
        activeFilterLabels={activeFilterLabels}
        onClear={clearFilters}
      >
        <Stack
          direction={{ xs: 'column', md: 'row' }}
          spacing={1}
          alignItems={{ xs: 'stretch', md: 'center' }}
        >
          <TextField
            label="검색어"
            size="small"
            value={filters.keyword}
            onChange={(event) =>
              onFiltersChange({ ...filters, keyword: event.target.value })
            }
            placeholder="전표번호, 원본 거래, 계정"
            sx={{ minWidth: { md: 260 }, flex: 1 }}
          />
          <TextField
            select
            label="상태"
            size="small"
            value={filters.status}
            onChange={(event) =>
              onFiltersChange({ ...filters, status: event.target.value })
            }
            sx={{ minWidth: { md: 150 } }}
          >
            <MenuItem value="">전체</MenuItem>
            {filterOptions.statuses.map((status) => (
              <MenuItem key={status} value={status}>
                {status}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label="출처"
            size="small"
            value={filters.sourceKind}
            onChange={(event) =>
              onFiltersChange({ ...filters, sourceKind: event.target.value })
            }
            sx={{ minWidth: { md: 180 } }}
          >
            <MenuItem value="">전체</MenuItem>
            {filterOptions.sourceKinds.map((sourceKind) => (
              <MenuItem key={sourceKind} value={sourceKind}>
                {readJournalEntrySourceKindLabel(sourceKind)}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label="시작일"
            size="small"
            type="date"
            value={filters.dateFrom}
            onChange={(event) =>
              onFiltersChange({ ...filters, dateFrom: event.target.value })
            }
            InputLabelProps={{ shrink: true }}
            sx={{ minWidth: { md: 150 } }}
          />
          <TextField
            label="종료일"
            size="small"
            type="date"
            value={filters.dateTo}
            onChange={(event) =>
              onFiltersChange({ ...filters, dateTo: event.target.value })
            }
            InputLabelProps={{ shrink: true }}
            sx={{ minWidth: { md: 150 } }}
          />
          <Button
            variant="outlined"
            disabled={!hasActiveFilter}
            sx={{ flexShrink: 0, minWidth: 88, whiteSpace: 'nowrap' }}
            onClick={clearFilters}
          >
            초기화
          </Button>
        </Stack>
      </ResponsiveFilterPanel>
    </Stack>
  );
}

function JournalEntryDetailCard({
  entry,
  adjustmentPeriod,
  onReverse,
  onCorrect
}: {
  entry: JournalEntryItem;
  adjustmentPeriod: AccountingPeriodItem | null;
  onReverse: () => void;
  onCorrect: () => void;
}) {
  const { canManage } = useWorkspaceAccess();
  const { canReverse, canCorrect } = readJournalAdjustmentEligibility(
    entry,
    canManage ? adjustmentPeriod : null
  );

  return (
    <SectionCard
      title={`${entry.entryNumber} 전표 상세`}
      description={buildJournalEntryDescription(entry)}
    >
      <Stack spacing={appLayout.cardGap}>
        <Stack
          direction={{ xs: 'column', lg: 'row' }}
          spacing={appLayout.fieldGap}
          justifyContent="space-between"
          alignItems={{ xs: 'flex-start', lg: 'center' }}
        >
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={appLayout.fieldGap}
            useFlexGap
            flexWrap="wrap"
          >
            <DetailFact
              label="전표 상태"
              value={<StatusChip label={entry.status} />}
            />
            <DetailFact label="전표 일자" value={formatDate(entry.entryDate)} />
            <DetailFact
              label="총 금액"
              value={formatWon(readJournalEntryTotalAmount(entry))}
            />
            <DetailFact
              label="원본 거래"
              value={entry.sourceCollectedTransactionTitle ?? '-'}
            />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            {entry.sourceCollectedTransactionId ? (
              <Button
                size="small"
                component={Link}
                href={
                  `/transactions?transactionId=${entry.sourceCollectedTransactionId}` as Route
                }
                variant="outlined"
              >
                원본 거래 보기
              </Button>
            ) : null}
            <Button
              size="small"
              variant="outlined"
              disabled={!canReverse}
              onClick={onReverse}
            >
              반전 전표
            </Button>
            <Button
              size="small"
              variant="contained"
              disabled={!canCorrect}
              onClick={onCorrect}
            >
              정정 전표
            </Button>
          </Stack>
        </Stack>

        <Typography variant="caption" color="text.secondary">
          {entry.sourceKind === 'OPENING_BALANCE' ||
          entry.sourceKind === 'CARRY_FORWARD'
            ? '기초 잔액과 이월은 일반 전표 조정으로 변경할 수 없습니다.'
            : entry.reversesJournalEntryId
              ? '반전 전표는 다시 반전하거나 정정할 수 없습니다. 필요한 거래는 새로 등록하세요.'
              : entry.status !== 'POSTED'
                ? '이미 반전 또는 정정 처리된 전표는 추가 조정 대상이 아닙니다.'
                : !canManage
                  ? '전표 반전과 정정은 소유자와 관리자만 실행할 수 있습니다.'
                  : canReverse
                    ? entry.hasPostedRepayment
                      ? '상환 일정에 연결된 전표는 먼저 반전한 뒤 부채 관리에서 일정을 다시 처리하세요.'
                      : canCorrect
                        ? `${adjustmentPeriod?.monthLabel}에 반전 또는 정정 전표를 생성할 수 있습니다.`
                        : `원전표의 운영 월이 달라 ${adjustmentPeriod?.monthLabel}에는 반전 전표만 생성할 수 있습니다.`
                    : '전표 입력 가능한 운영 기간이 없어 조정 전표를 시작할 수 없습니다.'}
        </Typography>

        {hasAdjustmentMetadata(entry) ? (
          <Box
            sx={{
              px: appLayout.cardPadding,
              py: { xs: 1.25, md: 1.5 },
              borderRadius: 2,
              bgcolor: 'background.default',
              border: (theme) => `1px solid ${theme.palette.divider}`
            }}
          >
            <Stack spacing={0.75}>
              <Typography variant="subtitle2">조정 흐름</Typography>
              {buildAdjustmentMetadataRows(entry).map((row) => (
                <Typography
                  key={`${entry.id}-${row.label}`}
                  variant="body2"
                  color="text.secondary"
                >
                  {row.label}: {row.value}
                </Typography>
              ))}
            </Stack>
          </Box>
        ) : null}

        {entry.memo ? (
          <Box
            sx={{
              px: appLayout.cardPadding,
              py: { xs: 1.25, md: 1.5 },
              borderRadius: 2,
              bgcolor: 'action.hover'
            }}
          >
            <Typography variant="body2" color="text.secondary">
              {entry.memo}
            </Typography>
          </Box>
        ) : null}

        <Stack divider={<Divider flexItem />} spacing={0}>
          {entry.lines.map((line) => (
            <Stack
              key={line.id}
              direction={{ xs: 'column', md: 'row' }}
              spacing={appLayout.fieldGap}
              justifyContent="space-between"
              sx={{ py: { xs: 1.25, md: 1.5 } }}
            >
              <Stack spacing={0.5} sx={{ minWidth: 0 }}>
                <Typography variant="subtitle2">
                  {line.lineNumber}. {line.accountSubjectCode}{' '}
                  {line.accountSubjectName}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {line.fundingAccountName
                    ? `자금수단: ${line.fundingAccountName}`
                    : '자금수단 없음'}
                </Typography>
                {line.description ? (
                  <Typography variant="body2" color="text.secondary">
                    {line.description}
                  </Typography>
                ) : null}
              </Stack>
              <Stack
                spacing={0.5}
                alignItems={{ xs: 'flex-start', md: 'flex-end' }}
              >
                <Typography variant="body2">
                  차변 {formatWon(line.debitAmount)}
                </Typography>
                <Typography variant="body2">
                  대변 {formatWon(line.creditAmount)}
                </Typography>
              </Stack>
            </Stack>
          ))}
        </Stack>
      </Stack>
    </SectionCard>
  );
}

function DetailFact({
  label,
  value
}: {
  label: string;
  value: React.ReactNode;
}) {
  return (
    <Stack spacing={0.35}>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      {typeof value === 'string' ? (
        <Typography variant="body2">{value}</Typography>
      ) : (
        value
      )}
    </Stack>
  );
}

function buildJournalEntryDescription(entry: JournalEntryItem) {
  const sourceDescription = readJournalEntrySourceDescription(entry);

  return [
    sourceDescription,
    entry.sourceCollectedTransactionTitle
      ? `원본 거래: ${entry.sourceCollectedTransactionTitle}`
      : null
  ]
    .filter(Boolean)
    .join(' ');
}

function readJournalEntrySourceKindLabel(entry: JournalEntryItem | string) {
  if (typeof entry !== 'string' && entry.sourceKind === 'MANUAL_ADJUSTMENT') {
    if (entry.reversesJournalEntryId) {
      return '취소전표';
    }

    if (entry.correctsJournalEntryId) {
      return '정정전표';
    }

    return '조정전표';
  }

  const sourceKind = typeof entry === 'string' ? entry : entry.sourceKind;

  switch (sourceKind) {
    case 'COLLECTED_TRANSACTION':
      return '수집 거래 확정';
    case 'PLAN_SETTLEMENT':
      return '계획 정산';
    case 'OPENING_BALANCE':
      return '기초 잔액';
    case 'CARRY_FORWARD':
      return '차기 이월';
    case 'MANUAL_ADJUSTMENT':
      return '수동 조정';
    default:
      return sourceKind;
  }
}

function readJournalEntrySourceDescription(entry: JournalEntryItem) {
  if (entry.sourceKind === 'COLLECTED_TRANSACTION') {
    return '수집 거래 확정으로 생성된 전표입니다.';
  }

  if (entry.sourceKind === 'MANUAL_ADJUSTMENT') {
    if (entry.reversesJournalEntryId) {
      return '승인취소 또는 취소 처리로 생성된 취소전표입니다.';
    }

    if (entry.correctsJournalEntryId) {
      return '운영 중 정정 처리로 생성된 정정전표입니다.';
    }

    return '운영 중 조정 처리로 생성된 조정전표입니다.';
  }

  return `출처: ${entry.sourceKind}`;
}

function readJournalEntryTotalAmount(entry: JournalEntryItem) {
  return entry.lines.reduce((total, line) => total + line.debitAmount, 0);
}

function hasAdjustmentMetadata(entry: JournalEntryItem) {
  return buildAdjustmentMetadataRows(entry).length > 0;
}

function buildAdjustmentMetadataRows(entry: JournalEntryItem) {
  return [
    entry.reversesJournalEntryNumber
      ? { label: '반전 원본', value: entry.reversesJournalEntryNumber }
      : null,
    entry.reversedByJournalEntryNumber
      ? { label: '후속 반전 전표', value: entry.reversedByJournalEntryNumber }
      : null,
    entry.correctsJournalEntryNumber
      ? { label: '정정 원본', value: entry.correctsJournalEntryNumber }
      : null,
    entry.correctionEntryNumbers && entry.correctionEntryNumbers.length > 0
      ? {
          label: '후속 정정 전표',
          value: entry.correctionEntryNumbers.join(', ')
        }
      : null,
    entry.correctionReason
      ? { label: '정정 사유', value: entry.correctionReason }
      : null,
    entry.createdByActorType
      ? {
          label: '생성 주체',
          value:
            entry.createdByActorType === 'TENANT_MEMBERSHIP'
              ? entry.createdByMembershipId
                ? `작업 사용자 (${entry.createdByMembershipId})`
                : '작업 사용자'
              : '시스템'
        }
      : null
  ].filter((row): row is { label: string; value: string } => row != null);
}
