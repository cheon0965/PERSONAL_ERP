import assert from 'node:assert/strict';
import test from 'node:test';
import { QueryClient } from '@tanstack/react-query';
import { createE2ECurrentUser } from '../e2e/support/auth-transactions-fixtures';
import { invalidateWorkspaceQueries } from '../src/shared/api/invalidate-workspace-queries';
import {
  readSessionCacheScope,
  readWorkspaceAccess
} from '../src/shared/auth/workspace-access';

test('workspace writes require an active membership, tenant and ledger, even for admins', () => {
  const user = createE2ECurrentUser();
  user.isSystemAdmin = true;
  const workspace = user.currentWorkspace!;
  const readOnly = { canManage: false, canEdit: false };
  assert.deepEqual(readWorkspaceAccess(null), readOnly);
  for (const role of ['OWNER', 'MANAGER', 'EDITOR', 'VIEWER'] as const) {
    workspace.membership.role = role;
    assert.deepEqual(readWorkspaceAccess(user), {
      canManage: role === 'OWNER' || role === 'MANAGER',
      canEdit: role !== 'VIEWER'
    });
  }
  workspace.membership.role = 'OWNER';
  workspace.membership.status = 'SUSPENDED';
  assert.deepEqual(readWorkspaceAccess(user), readOnly);
  workspace.membership.status = 'ACTIVE';
  workspace.tenant.status = 'SUSPENDED';
  assert.deepEqual(readWorkspaceAccess(user), readOnly);
  workspace.tenant.status = 'TRIAL';
  assert.equal(readWorkspaceAccess(user).canManage, true);
  workspace.ledger!.baseCurrency = 'USD';
  assert.deepEqual(readWorkspaceAccess(user), readOnly);
  workspace.ledger!.baseCurrency = 'KRW';
  workspace.ledger!.status = 'ARCHIVED';
  assert.deepEqual(readWorkspaceAccess(user), readOnly);
  workspace.ledger = null;
  assert.deepEqual(readWorkspaceAccess(user), readOnly);
});

test('session cache follows workspace access changes and ignores profile edits', () => {
  const user = createE2ECurrentUser();
  const scope = readSessionCacheScope(user);
  const workspace = user.currentWorkspace!;
  user.name = 'New display name';
  assert.equal(readSessionCacheScope(user), scope);
  assert.notEqual(readSessionCacheScope({ ...user, id: 'another' }), scope);
  assert.notEqual(
    readSessionCacheScope({ ...user, isSystemAdmin: true }),
    scope
  );
  for (const change of [
    { tenant: { ...workspace.tenant, id: 'another-tenant' } },
    { ledger: { ...workspace.ledger!, id: 'another-ledger' } },
    { ledger: { ...workspace.ledger!, baseCurrency: 'USD' } },
    { membership: { ...workspace.membership, role: 'VIEWER' as const } },
    { membership: { ...workspace.membership, status: 'REMOVED' as const } },
    { supportContext: { enabled: true, startedAt: null } }
  ]) {
    assert.notEqual(
      readSessionCacheScope({
        ...user,
        currentWorkspace: { ...workspace, ...change }
      }),
      scope
    );
  }
});

test('transaction and posting updates invalidate all linked views without touching unrelated queries', async () => {
  const client = new QueryClient();
  const linked = [
    ['collected-transactions'],
    ['dashboard-summary'],
    ['funding-account-status', '2026-04'],
    ['reference-data', 'funding-accounts'],
    ['reference-data', 'funding-accounts', 'management'],
    ['import-batches', 'batch'],
    ['import-row-collect-preview', 'batch', 'row'],
    ['operations-alerts'],
    ['plan-items', 'period'],
    ['liabilities', 'agreement', 'repayments'],
    ['vehicle-fuel-logs'],
    ['vehicle-maintenance-logs'],
    ['vehicle-operating-summary']
  ];
  const posting = [['journal-entries'], ['accounting-periods', 'current']];
  const closing = [
    ['financial-statements', 'period'],
    ['carry-forwards', 'period']
  ];
  const untouched = [
    ['reference-data', 'categories'],
    ['auth', 'workspaces']
  ];
  for (const key of [...linked, ...posting, ...closing, ...untouched])
    client.setQueryData(key, []);
  const verify = (keys: string[][], value: boolean) => {
    for (const key of keys)
      assert.equal(
        client.getQueryState(key)?.isInvalidated,
        value,
        key.join('/')
      );
  };
  await invalidateWorkspaceQueries(client, 'transactions');
  verify(linked, true);
  verify([...posting, ...closing, ...untouched], false);
  await invalidateWorkspaceQueries(client, 'journal');
  verify(posting, true);
  await invalidateWorkspaceQueries(client, 'periods');
  verify(closing, true);
  verify(untouched, false);
  client.clear();
});

test('insurance and recurring rule changes update both lists and cached details', async () => {
  const client = new QueryClient();
  const keys = [
    ['recurring-rules'],
    ['recurring-rules', 'rule'],
    ['insurance-policies'],
    ['dashboard-summary']
  ];
  for (const key of keys) client.setQueryData(key, []);
  await invalidateWorkspaceQueries(client, 'recurring');
  for (const key of keys)
    assert.equal(client.getQueryState(key)?.isInvalidated, true);
  client.clear();
});
