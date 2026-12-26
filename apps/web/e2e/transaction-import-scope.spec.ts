import { e2eNavigationTree } from './support/navigation-fixtures';
import {
  createDashboardSummary,
  createMonthlyOperationsPeriods
} from './support/monthly-operations-fixtures';
import { expect, test, type Page } from '@playwright/test';
import type {
  CollectedTransactionItem,
  ImportBatchItem
} from '@personal-erp/contracts';
import {
  buildE2EAccountingPeriod,
  buildE2EAuthWorkspacesResponse,
  e2eApiRoutePattern
} from './support/auth-transactions-common';
import {
  buildReferenceDataReadinessSummary,
  createE2ECategories,
  createE2ECurrentUser,
  createE2EFundingAccounts,
  createE2ELedgerTransactionTypes
} from './support/auth-transactions-fixtures';

const date = '2026-04-02';
const titles = ['Coffee beans', 'Tea leaves'];
const period = buildE2EAccountingPeriod({
  id: 'open-period',
  month: '2026-04',
  status: 'OPEN',
  openedAt: '2026-04-01T00:00:00.000Z',
  lockedAt: null,
  hasOpeningBalanceSnapshot: false,
  openingBalanceSourceKind: null,
  statusHistory: []
});
const transactions: CollectedTransactionItem[] = titles.map((title, index) => ({
  id: `txn-${index}`,
  title,
  businessDate: date,
  type: 'EXPENSE',
  amountWon: 12000,
  fundingAccountName: '사업 운영 통장',
  categoryName: '원재료비',
  sourceKind: 'MANUAL',
  postingStatus: 'READY_TO_POST',
  postedJournalEntryId: null,
  postedJournalEntryNumber: null,
  matchedPlanItemId: null,
  matchedPlanItemTitle: null
}));
const batch: ImportBatchItem = {
  id: 'active',
  sourceKind: 'MANUAL_UPLOAD',
  fileName: 'active.csv',
  fileHash: 'hash',
  fundingAccountId: 'acc-main',
  fundingAccountName: '사업 운영 통장',
  fundingAccountType: 'BANK',
  rowCount: titles.length,
  parseStatus: 'COMPLETED',
  uploadedAt: '2026-04-02T09:00:00.000Z',
  parsedRowCount: titles.length,
  failedRowCount: 0,
  rows: titles.map((title, index) => ({
    id: `row-${index}`,
    rowNumber: index + 2,
    parseStatus: 'PARSED',
    parseError: null,
    sourceFingerprint: `sf:v1:${index}`,
    createdCollectedTransactionId: null,
    collectionSummary: null,
    rawPayload: {
      parsed: {
        occurredOn: date,
        title,
        amount: 12000,
        direction: 'WITHDRAWAL'
      }
    }
  }))
};

test.beforeEach(async ({ page }) => {
  const user = createE2ECurrentUser();
  const fundingAccounts = createE2EFundingAccounts();
  fundingAccounts.push({
    id: 'acc-card',
    name: '사업용 카드',
    type: 'CARD',
    balanceWon: 0,
    status: 'ACTIVE',
    bootstrapStatus: 'NOT_REQUIRED'
  });
  const categories = createE2ECategories();
  const responses: Record<string, unknown> = {
    'POST /api/auth/refresh': { accessToken: 'playwright-test', user },
    'GET /api/auth/workspaces': buildE2EAuthWorkspacesResponse(user),
    'GET /api/navigation/tree': e2eNavigationTree,
    'GET /api/accounting-periods/current': period,
    'GET /api/accounting-periods': [period],
    'GET /api/funding-accounts': fundingAccounts,
    'GET /api/categories': categories,
    'GET /api/ledger-transaction-types': createE2ELedgerTransactionTypes(),
    'GET /api/reference-data/readiness': buildReferenceDataReadinessSummary({
      fundingAccounts,
      categories
    }),
    'GET /api/journal-entries': [],
    'GET /api/collected-transactions': transactions,
    'GET /api/import-batches': [batch],
    'GET /api/import-batches/active/collection-jobs/active': null,
    'POST /api/import-batches/active/rows/row-1/collect-preview': {
      importedRowId: 'row-1',
      autoPreparation: { nextWorkflowStatus: 'REVIEWED', decisionReasons: [] }
    },
    'POST /api/collected-transactions': transactions[0],
    'POST /api/collected-transactions/confirm-bulk': {
      succeededCount: 1,
      skippedCount: 0,
      failedCount: 0,
      results: []
    },
    'POST /api/import-batches/active/rows/collect': {
      id: 'job',
      importBatchId: 'active',
      status: 'PENDING',
      requestedRowCount: 1
    },
    'GET /api/import-batches/active/collection-jobs/job': {
      id: 'job',
      importBatchId: 'active',
      status: 'SUCCEEDED',
      requestedRowCount: 1,
      processedRowCount: 1,
      succeededCount: 1,
      failedCount: 0,
      results: []
    }
  };
  await page.route(e2eApiRoutePattern, async (route) => {
    const request = route.request();
    const key = `${request.method()} ${new URL(request.url()).pathname}`;
    expect(responses, key).toHaveProperty(key);
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(responses[key])
    });
  });
});

test('a deleted batch URL never opens or mutates the first remaining batch', async ({
  page
}) => {
  const requests: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/import-batches/')) {
      requests.push(`${request.method()} ${pathname}`);
    }
  });
  const loaded = page.waitForResponse('**/api/import-batches');
  await page.goto('/imports/deleted');
  await (await loaded).finished();
  await expect(page.getByText('선택한 배치를 찾지 못했습니다')).toBeVisible();
  await expect(
    page.getByRole('button', { name: '현재 배치 삭제' })
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: /거래 등록|일괄 등록|작업 중단/ })
  ).toHaveCount(0);
  expect(requests).toEqual([]);
});

async function filterTitle(page: Page) {
  const column = page.locator('[role="columnheader"][data-field="title"]');
  await column.hover();
  await column.locator('.MuiDataGrid-menuIconButton').click();
  await page.getByRole('menuitem', { name: 'Filter', exact: true }).click();
  const value = page.getByPlaceholder('Filter value');
  await value.fill('No matches');
  await expect(
    page.getByRole('button', { name: /일괄 (확정|등록) \(0건\)/ })
  ).toBeDisabled();
  await value.fill('Tea');
  await expect(
    page.getByRole('gridcell', { name: 'Tea leaves' })
  ).toBeVisible();
  await page.keyboard.press('Escape');
}

test('switching workspaces clears transaction filters, prior data and edit rights', async ({
  page
}) => {
  const first = createE2ECurrentUser();
  const next = createE2ECurrentUser();
  const workspace = next.currentWorkspace!;
  workspace.tenant.id = 'tenant-next';
  workspace.tenant.name = 'Second workspace';
  workspace.tenant.slug = 'second';
  workspace.ledger!.id = 'ledger-next';
  workspace.membership.id = 'membership-next';
  workspace.membership.role = 'VIEWER';
  let switched = false;
  await page.route('**/api/auth/workspaces', (route) =>
    route.fulfill({
      json: {
        items: [
          { ...first.currentWorkspace!, isCurrent: !switched },
          { ...workspace, isCurrent: switched }
        ]
      }
    })
  );
  await page.route('**/api/auth/current-workspace', (route) => {
    switched = true;
    return route.fulfill({ json: { user: next } });
  });
  await page.route('**/api/collected-transactions', (route) =>
    route.fulfill({
      json: switched
        ? [{ ...transactions[0], id: 'txn-other', title: 'New ledger item' }]
        : transactions
    })
  );
  await page.goto('/transactions');
  const create = page.getByRole('button', { name: '수집 거래 등록' });
  await expect(create).toBeEnabled();
  await expect(
    page.getByRole('gridcell', { name: 'Coffee beans' })
  ).toBeVisible();
  await filterTitle(page);
  await page.getByRole('button', { name: '기준', exact: true }).click();
  await page.getByRole('button', { name: /Second workspace/ }).click();
  await expect(
    page.getByRole('gridcell', { name: 'New ledger item' })
  ).toBeVisible();
  await expect(page.getByRole('gridcell', { name: 'Tea leaves' })).toHaveCount(
    0
  );
  await expect(create).toBeDisabled();
});

test('transaction bulk confirmation submits only IDs in the column filter', async ({
  page
}) => {
  await page.goto('/transactions');
  await expect(
    page.getByRole('button', { name: '전표 준비 일괄 확정 (2건)' })
  ).toBeEnabled();
  await filterTitle(page);
  page.once('dialog', (dialog) => dialog.accept());
  const submitted = page.waitForRequest(
    '**/api/collected-transactions/confirm-bulk'
  );
  await page.getByRole('button', { name: '전표 준비 일괄 확정 (1건)' }).click();
  expect((await submitted).postDataJSON().transactionIds).toEqual(['txn-1']);
});

test('import bulk collection keeps the filtered IDs when switching to mobile cards', async ({
  page
}) => {
  await page.goto('/imports/active');
  await expect(
    page.getByRole('button', { name: '등록 가능 행 일괄 등록 (2건)' })
  ).toBeEnabled();
  await filterTitle(page);
  await expect(
    page.getByRole('button', { name: '등록 가능 행 일괄 등록 (1건)' })
  ).toBeEnabled();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole('button', { name: '열 필터 해제' })
  ).toBeVisible();
  await expect(page.getByText('Coffee beans')).toHaveCount(0);
  const submitted = page.waitForRequest(
    '**/api/import-batches/active/rows/collect'
  );
  await page
    .getByRole('button', { name: '등록 가능 행 일괄 등록 (1건)' })
    .click();
  expect((await submitted).postDataJSON().rowIds).toEqual(['row-1']);
});

test('an unlinked batch requires its own account even after cancelling single-row entry', async ({
  page
}) => {
  await page.route('**/api/import-batches', (route) =>
    route.fulfill({
      json: [
        {
          ...batch,
          fundingAccountId: null,
          fundingAccountName: null,
          fundingAccountType: null
        }
      ]
    })
  );
  await page.goto('/imports/active');
  const submit = page.getByRole('button', {
    name: '등록 가능 행 일괄 등록 (2건)'
  });
  await expect(submit).toBeDisabled();
  await page
    .getByRole('row')
    .filter({ hasText: 'Tea leaves' })
    .getByRole('button', { name: '거래 등록' })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('combobox', { name: /^자금수단/ })
    .click();
  await page.getByRole('option', { name: '사업용 카드' }).click();
  await page.getByRole('button', { name: '닫기', exact: true }).click();
  await expect(submit).toBeDisabled();
  await page.getByRole('combobox', { name: '일괄 등록 자금수단' }).click();
  await page.getByRole('option', { name: '비용 예비 통장' }).click();
  const submitted = page.waitForRequest(
    '**/api/import-batches/active/rows/collect'
  );
  await submit.click();
  expect((await submitted).postDataJSON()).toMatchObject({
    fundingAccountId: 'acc-reserve',
    rowIds: ['row-0', 'row-1']
  });
});

test('finishing a job preserves newer selections and the open single-row target', async ({
  page
}) => {
  let finished = false;
  const job = {
    id: 'other-job',
    importBatchId: batch.id,
    status: 'RUNNING',
    requestedRowCount: 1,
    processedRowCount: 0,
    succeededCount: 0,
    failedCount: 0,
    results: []
  };
  await page.route(
    '**/api/import-batches/active/collection-jobs/active',
    (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify(finished ? null : job)
      })
  );
  await page.route(
    '**/api/import-batches/active/collection-jobs/other-job',
    (route) =>
      route.fulfill({
        json: finished
          ? { ...job, status: 'FAILED', processedRowCount: 1, failedCount: 1 }
          : job
      })
  );
  await page.goto('/imports/active');
  await expect(page.getByText(/일괄 등록 RUNNING/)).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: 'Tea leaves' });
  await row.getByRole('checkbox').check();
  await row.getByRole('button', { name: '거래 등록' }).click();
  const activeRow = page.getByText('#3 Tea leaves', { exact: true });
  await expect(activeRow).toBeVisible();
  const reloaded = page.waitForResponse('**/api/import-batches');
  finished = true;
  await (await reloaded).finished();
  await expect(activeRow).toBeVisible();
  await page.getByRole('button', { name: '닫기', exact: true }).click();
  await expect(row.getByRole('checkbox')).toBeChecked();
  const submitted = page.waitForRequest(
    '**/api/import-batches/active/rows/collect'
  );
  await page.getByRole('button', { name: '선택 행 일괄 등록 (1건)' }).click();
  expect((await submitted).postDataJSON().rowIds).toEqual(['row-1']);
});

test('a manual bank transfer sends the two selected accounts and direction', async ({
  page
}) => {
  await page.goto('/transactions');
  await expect(
    page.getByRole('button', { name: '전표 준비 일괄 확정 (2건)' })
  ).toBeEnabled();
  await page.getByRole('button', { name: '수집 거래 등록' }).click();
  const form = page.locator('form');
  await form.getByRole('textbox', { name: '적요' }).fill('예비 통장으로 이체');
  await form.getByRole('spinbutton', { name: '금액 (원)' }).fill('10000');
  await form.getByRole('combobox', { name: '거래 성격' }).click();
  await page.getByRole('option', { name: '이체', exact: true }).click();
  await expect(form.getByRole('combobox', { name: '카테고리' })).toHaveCount(0);
  await form.getByRole('combobox', { name: '상대 자금수단' }).click();
  await expect(page.getByRole('option', { name: '사업용 카드' })).toHaveCount(
    0
  );
  await page.getByRole('option', { name: '비용 예비 통장' }).click();
  await form.getByRole('combobox', { name: '자금수단 기준 방향' }).click();
  await page.getByRole('option', { name: /출금/ }).click();
  const submitted = page.waitForRequest(
    (request) =>
      request.url().endsWith('/api/collected-transactions') &&
      request.method() === 'POST'
  );
  await form.getByRole('button', { name: '수집 거래 등록' }).click();
  const body = (await submitted).postDataJSON();
  expect(body).toMatchObject({
    type: 'TRANSFER',
    fundingAccountId: 'acc-main',
    ledgerTransactionTypeId: 'ltt-transfer-basic',
    counterpartyFundingAccountId: 'acc-reserve',
    fundingAccountDirection: 'OUTFLOW',
    amountWon: 10000
  });
  expect(body).not.toHaveProperty('categoryId');
});

test('switching transfer policies clears stale account and direction on edit', async ({
  page
}) => {
  const transfer: CollectedTransactionItem = {
    ...transactions[0]!,
    title: '예비 통장에서 입금',
    type: 'TRANSFER',
    categoryName: '-',
    ledgerTransactionTypeId: 'ltt-transfer-basic',
    counterpartyFundingAccountId: 'acc-reserve',
    fundingAccountDirection: 'INFLOW'
  };
  await page.route('**/api/collected-transactions', (route) =>
    route.fulfill({ json: [transfer] })
  );
  await page.route('**/api/collected-transactions/txn-0', (route) =>
    route.fulfill({
      json:
        route.request().method() === 'PATCH'
          ? {
              ...transfer,
              ...route.request().postDataJSON(),
              postingStatus: 'REVIEWED'
            }
          : {
              ...transfer,
              fundingAccountId: 'acc-main',
              categoryId: null,
              memo: null
            }
    })
  );
  await page.goto('/transactions');
  await page.getByRole('button', { name: '수정', exact: true }).click();
  const form = page.locator('form');
  const policy = form.getByRole('combobox', { name: '이체 유형' });
  const counterparty = form.getByRole('combobox', { name: /^상대 자금수단/ });
  const direction = form.getByRole('combobox', { name: '자금수단 기준 방향' });
  await expect(counterparty).toHaveText('비용 예비 통장');
  await expect(direction).toContainText('입금');
  await policy.click();
  await page.getByRole('option', { name: '카드대금 결제' }).click();
  await expect(direction).toContainText('출금');
  await expect(direction).toBeDisabled();
  await counterparty.click();
  await page.getByRole('option', { name: '사업용 카드' }).click();
  await policy.click();
  await page.getByRole('option', { name: '기본 이체' }).click();
  await expect(direction).toBeEnabled();
  const submitted = page.waitForRequest(
    (request) =>
      request.url().endsWith('/api/collected-transactions/txn-0') &&
      request.method() === 'PATCH'
  );
  await form.getByRole('button', { name: '수집 거래 수정' }).click();
  expect((await submitted).postDataJSON()).toMatchObject({
    type: 'TRANSFER',
    fundingAccountId: 'acc-main',
    ledgerTransactionTypeId: 'ltt-transfer-basic',
    counterpartyFundingAccountId: null,
    fundingAccountDirection: null
  });
});

test('single confirmation refreshes a cached dashboard on in-app navigation', async ({
  page
}) => {
  const summary = createDashboardSummary({
    period,
    previousLockedPeriod: createMonthlyOperationsPeriods().previousLocked,
    carryForwardGenerated: false,
    planItemsGenerated: false
  });
  let confirmed = false;
  await page.route('**/api/dashboard/summary*', (route) =>
    route.fulfill({
      json: {
        ...summary,
        confirmedExpenseWon: confirmed ? 1832000 : 1820000
      }
    })
  );
  await page.route('**/api/collected-transactions/txn-0/confirm', (route) => {
    confirmed = true;
    return route.fulfill({
      status: 201,
      json: { id: 'posted-0', entryNumber: '202604-0007' }
    });
  });
  await page.goto('/transactions');
  await expect(
    page.getByRole('gridcell', { name: 'Coffee beans' })
  ).toBeVisible();
  const originalPage = await page.evaluateHandle(() => document);
  const dashboardLink = page.locator('a[href="/dashboard"]:visible').first();
  await dashboardLink.click();
  await expect(
    page.getByText('₩1,820,000', { exact: true }).first()
  ).toBeVisible();
  await page.goBack();
  await page
    .getByRole('row')
    .filter({ hasText: 'Coffee beans' })
    .getByRole('button', { name: '전표 확정' })
    .click();
  await expect(
    page.getByText('202604-0007 전표를 생성하고 수집 거래를 확정했습니다.')
  ).toBeVisible();
  await dashboardLink.click();
  await expect(
    page.getByText('₩1,832,000', { exact: true }).first()
  ).toBeVisible();
  expect(await originalPage.evaluate((doc) => doc === document)).toBe(true);
});

test('a viewer can read transactions and import rows without write actions', async ({
  page
}) => {
  const user = createE2ECurrentUser();
  user.currentWorkspace!.membership.role = 'VIEWER';
  await page.route('**/api/auth/refresh', (route) =>
    route.fulfill({ json: { accessToken: 'viewer-token', user } })
  );
  await page.goto('/transactions');
  await expect(
    page.getByRole('gridcell', { name: 'Coffee beans' })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: '수집 거래 등록' })
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: '전표 준비 일괄 확정 (2건)' })
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: '전표 확정', exact: true })
  ).toHaveCount(0);
  await page.goto('/imports/active');
  await expect(
    page.getByRole('button', { name: '현재 배치 삭제' })
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: '등록 가능 행 일괄 등록 (2건)' })
  ).toBeDisabled();
  await expect(
    page
      .getByRole('row')
      .filter({ hasText: 'Tea leaves' })
      .getByRole('button', { name: '거래 등록' })
  ).toBeDisabled();
});

test('empty and failed menu lookups never start protected page requests', async ({
  page
}) => {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/collected-transactions')
      requests.push(request.url());
  });
  await page.route('**/api/navigation/tree', (route) =>
    route.fulfill({ json: { items: [] } })
  );
  await page.goto('/transactions');
  await expect(
    page.getByText('현재 역할에 허용된 메뉴가 아닙니다.')
  ).toBeVisible();
  await page.route('**/api/navigation/tree', (route) =>
    route.fulfill({ status: 403, json: { message: 'Access denied' } })
  );
  await page.reload();
  await expect(
    page.getByText('메뉴 권한을 확인하지 못했습니다.')
  ).toBeVisible();
  expect(requests).toEqual([]);
  await page.route('**/api/navigation/tree', (route) =>
    route.fulfill({ json: e2eNavigationTree })
  );
  await page.getByRole('button', { name: '다시 시도', exact: true }).click();
  await expect(
    page.getByRole('gridcell', { name: 'Coffee beans' })
  ).toBeVisible();
});
