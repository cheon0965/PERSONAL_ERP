import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequestTestContext } from '../../support/request-api/index';

test('GET /settings/workspace returns the current workspace settings', async () => {
  const context = await createRequestTestContext();

  try {
    const response = await context.request('/settings/workspace', {
      headers: context.authHeaders()
    });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      tenant: {
        id: 'tenant-1',
        name: 'Demo Workspace',
        slug: 'demo-tenant',
        status: 'ACTIVE'
      },
      ledger: {
        id: 'ledger-1',
        name: '사업 장부',
        baseCurrency: 'KRW',
        timezone: 'Asia/Seoul',
        status: 'ACTIVE',
        openedFromYearMonth: '2026-01',
        closedThroughYearMonth: null
      },
      membershipRole: 'OWNER',
      canManage: true
    });
  } finally {
    await context.close();
  }
});

test('PATCH /settings/workspace updates tenant and default ledger settings', async () => {
  const context = await createRequestTestContext();

  try {
    const response = await context.request('/settings/workspace', {
      method: 'PATCH',
      headers: context.authHeaders(),
      body: {
        tenantName: 'Ops Workspace',
        tenantSlug: 'ops-workspace',
        tenantStatus: 'ACTIVE',
        ledgerName: '운영 장부',
        baseCurrency: 'KRW',
        timezone: 'Asia/Tokyo'
      }
    });

    assert.equal(response.status, 200);
    assert.equal(context.state.tenants[0]?.name, 'Ops Workspace');
    assert.equal(context.state.tenants[0]?.slug, 'ops-workspace');
    assert.equal(context.state.tenants[0]?.status, 'ACTIVE');
    assert.equal(context.state.ledgers[0]?.name, '운영 장부');
    assert.equal(context.state.ledgers[0]?.baseCurrency, 'KRW');
    assert.equal(context.state.ledgers[0]?.timezone, 'Asia/Tokyo');
    assert.equal(
      context.state.workspaceAuditEvents.some(
        (event) =>
          event.action === 'workspace_settings.update' &&
          event.result === 'SUCCESS'
      ),
      true
    );

    const meResponse = await context.request('/auth/me', {
      headers: context.authHeaders()
    });
    assert.equal(
      (meResponse.body as { currentWorkspace: { tenant: { name: string } } })
        .currentWorkspace.tenant.name,
      'Ops Workspace'
    );
  } finally {
    await context.close();
  }
});

test('PATCH /settings/workspace denies viewers', async () => {
  const context = await createRequestTestContext();

  try {
    const membership = context.state.memberships.find(
      (candidate) => candidate.id === 'membership-1'
    );
    assert.ok(membership);
    membership.role = 'VIEWER';

    const response = await context.request('/settings/workspace', {
      method: 'PATCH',
      headers: context.authHeaders(),
      body: {
        tenantName: 'Blocked Workspace',
        tenantSlug: 'blocked-workspace',
        tenantStatus: 'ACTIVE',
        ledgerName: '차단 장부',
        baseCurrency: 'KRW',
        timezone: 'Asia/Seoul'
      }
    });

    assert.equal(response.status, 403);
    assert.equal(
      context.state.workspaceAuditEvents.some(
        (event) =>
          event.action === 'workspace_settings.update' &&
          event.result === 'DENIED'
      ),
      true
    );
  } finally {
    await context.close();
  }
});

const settings = {
  tenantName: 'Updated',
  tenantSlug: 'updated',
  tenantStatus: 'ACTIVE',
  ledgerName: 'Updated ledger',
  baseCurrency: 'KRW',
  timezone: 'Asia/Seoul'
};

test('workspace settings preserve global tenant status and the KRW ledger currency', async () => {
  const context = await createRequestTestContext();
  try {
    const patch = (body: Record<string, string>) =>
      context.request('/settings/workspace', {
        method: 'PATCH',
        headers: context.authHeaders(),
        body: { ...settings, ...body }
      });
    assert.equal((await patch({ tenantStatus: 'SUSPENDED' })).status, 403);
    context.state.memberships[0]!.role = 'MANAGER';
    assert.equal((await patch({ tenantStatus: 'TRIAL' })).status, 403);
    assert.equal((await patch({ baseCurrency: 'USD' })).status, 400);
    assert.equal((await patch({ timezone: 'Invalid/City' })).status, 400);
    assert.equal(context.state.tenants[0]?.status, 'ACTIVE');
    assert.equal(context.state.ledgers[0]?.baseCurrency, 'KRW');
    assert.equal(context.state.tenants[0]?.name, 'Demo Workspace');
    assert.equal((await patch({})).status, 200);
  } finally {
    await context.close();
  }
});

test('inactive workspaces and unsupported currencies retain read access and reject workspace commands', async () => {
  const context = await createRequestTestContext();
  try {
    for (const [tenantStatus, ledgerStatus, currency] of [
      ['SUSPENDED', 'ACTIVE', 'KRW'],
      ['ARCHIVED', 'ACTIVE', 'KRW'],
      ['ACTIVE', 'SUSPENDED', 'KRW'],
      ['ACTIVE', 'ARCHIVED', 'KRW'],
      ['ACTIVE', 'ACTIVE', 'USD']
    ] as const) {
      context.state.tenants[0]!.status = tenantStatus;
      context.state.ledgers[0]!.status = ledgerStatus;
      context.state.ledgers[0]!.baseCurrency = currency;
      const headers = context.authHeaders();
      const read = await context.request('/settings/workspace', { headers });
      assert.equal(read.status, 200);
      assert.equal((read.body as { canManage: boolean }).canManage, false);
      const update = await context.request('/settings/workspace', {
        method: 'PATCH',
        headers,
        body: { ...settings, tenantStatus }
      });
      assert.equal(update.status, 403);
      const note = await context.request('/operations/notes', {
        method: 'POST',
        headers,
        body: { kind: 'GENERAL', title: 'Test', body: 'Test' }
      });
      assert.equal(note.status, 403);
    }
    context.state.tenants[0]!.status = 'TRIAL';
    context.state.ledgers[0]!.baseCurrency = 'KRW';
    const trial = await context.request('/settings/workspace', {
      method: 'PATCH',
      headers: context.authHeaders(),
      body: { ...settings, tenantStatus: 'TRIAL' }
    });
    assert.equal(trial.status, 200);
  } finally {
    await context.close();
  }
});
