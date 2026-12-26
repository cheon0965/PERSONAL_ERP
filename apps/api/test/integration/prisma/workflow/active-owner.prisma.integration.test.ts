import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cleanupIntegrationWorkspaceFixture,
  createIntegrationWorkspaceFixture,
  createRealApiPrismaIntegrationContext,
  type IntegrationWorkspaceFixture
} from '../../../support/prisma/context';

test('Real API/DB preserves an active owner during account locks and concurrent demotions', async (t) => {
  const context = await createRealApiPrismaIntegrationContext(t);
  if (!context) return;
  const { prisma, request } = context;
  const fixtures: IntegrationWorkspaceFixture[] = [];
  try {
    const first = await createIntegrationWorkspaceFixture(prisma, {
      prefix: 'owner-a'
    });
    fixtures.push(first);
    const second = await createIntegrationWorkspaceFixture(prisma, {
      prefix: 'owner-b'
    });
    fixtures.push(second);

    await prisma.user.update({
      where: { id: first.userId },
      data: { isSystemAdmin: true }
    });
    const { accessToken } = await context.login(first.email, first.password);
    const headers = { authorization: 'Bearer ' + accessToken };
    const lock = await request('/admin/users/' + second.userId + '/status', {
      method: 'PATCH',
      headers,
      body: { status: 'LOCKED', reason: 'Owner check' }
    });
    assert.equal(lock.status, 400);
    assert.equal(
      (await prisma.user.findUniqueOrThrow({ where: { id: second.userId } }))
        .status,
      'ACTIVE'
    );

    const other = await prisma.tenantMembership.create({
      data: {
        tenantId: first.tenantId,
        userId: second.userId,
        role: 'OWNER',
        status: 'ACTIVE'
      }
    });
    const changes = await Promise.all(
      [first.membershipId, other.id].map((id) =>
        request('/admin/members/' + id + '/role', {
          method: 'PATCH',
          headers,
          body: { role: 'MANAGER' }
        })
      )
    );
    assert.deepEqual(changes.map((r) => r.status).sort(), [200, 400]);
    assert.equal(
      await prisma.tenantMembership.count({
        where: {
          tenantId: first.tenantId,
          role: 'OWNER',
          status: 'ACTIVE',
          user: { status: 'ACTIVE' }
        }
      }),
      1
    );
  } finally {
    try {
      for (const fixture of fixtures) {
        await cleanupIntegrationWorkspaceFixture(prisma, fixture);
      }
    } finally {
      await context.close();
    }
  }
});
