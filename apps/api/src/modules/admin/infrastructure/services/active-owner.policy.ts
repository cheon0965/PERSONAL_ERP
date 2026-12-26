import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

// 멤버 변경과 계정 잠금은 동일한 사업장 행을 먼저 잠근 뒤 소유자를 다시 센다.
export async function lockOwnerPolicy(
  tx: Prisma.TransactionClient,
  tenantId: string
) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM Tenant WHERE id = ${tenantId} FOR UPDATE
  `;
  if (!rows.length) throw new NotFoundException('Workspace tenant not found');
}

export async function assertAnotherActiveOwner(
  tx: Prisma.TransactionClient,
  tenantId: string,
  membershipId: string
) {
  const count = await tx.tenantMembership.count({
    where: {
      tenantId,
      role: 'OWNER',
      status: 'ACTIVE',
      user: { status: 'ACTIVE' },
      id: { not: membershipId }
    }
  });
  if (count < 1) {
    throw new BadRequestException(
      '최소 1명의 활성 소유자가 남아 있어야 합니다.'
    );
  }
}
