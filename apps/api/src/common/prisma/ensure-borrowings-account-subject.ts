import type { Prisma } from '@prisma/client';
import { BORROWINGS_ACCOUNT_SUBJECT } from './standard-account-subject.catalog';

export async function ensureBorrowingsAccountSubject(
  prisma: Pick<Prisma.TransactionClient, 'accountSubject'>,
  workspace: { tenantId: string; ledgerId: string }
): Promise<string | null> {
  const { tenantId, ledgerId } = workspace;
  // 기존 장부에서 동시에 첫 계약을 등록해도 이미 사용 중인 코드는 덮어쓰지 않는다.
  await prisma.accountSubject.createMany({
    data: [{ tenantId, ledgerId, ...BORROWINGS_ACCOUNT_SUBJECT }],
    skipDuplicates: true
  });
  const subject = await prisma.accountSubject.findFirst({
    where: {
      tenantId,
      ledgerId,
      code: BORROWINGS_ACCOUNT_SUBJECT.code,
      name: BORROWINGS_ACCOUNT_SUBJECT.name,
      statementType: BORROWINGS_ACCOUNT_SUBJECT.statementType,
      normalSide: BORROWINGS_ACCOUNT_SUBJECT.normalSide,
      subjectKind: BORROWINGS_ACCOUNT_SUBJECT.subjectKind,
      isSystem: true,
      isActive: true
    },
    select: { id: true }
  });
  return subject?.id ?? null;
}
