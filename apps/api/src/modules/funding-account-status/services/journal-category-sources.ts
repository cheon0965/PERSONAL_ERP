import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../common/prisma/prisma.service';

const linkSelect = {
  id: true,
  sourceCollectedTransactionId: true,
  reversesJournalEntryId: true,
  correctsJournalEntryId: true
} satisfies Prisma.JournalEntrySelect;

const categorySelect = {
  id: true,
  category: { select: { name: true } },
  ledgerTransactionType: { select: { flowKind: true } }
} satisfies Prisma.CollectedTransactionSelect;

export type JournalLink = Prisma.JournalEntryGetPayload<{
  select: typeof linkSelect;
}>;
export type CategorySource = Prisma.CollectedTransactionGetPayload<{
  select: typeof categorySelect;
}>;

function parentId(entry: JournalLink) {
  return entry.reversesJournalEntryId ?? entry.correctsJournalEntryId;
}

// 금액과 귀속 월은 유효 전표를 따른다. 정정·역분개 이력에서는 원거래의 분류만 가져온다.
export async function readJournalCategorySources(
  prisma: PrismaService,
  workspace: { tenantId: string; ledgerId: string },
  entries: JournalLink[],
  transactions: CategorySource[]
) {
  const { tenantId, ledgerId } = workspace;
  const links = new Map(entries.map((entry) => [entry.id, entry]));
  let frontier = entries;

  // 다른 월의 원전표와 정정으로 대체된 전표는 당월 유효 전표 목록에 없을 수 있다.
  while (frontier.length) {
    const ids = new Set<string>();
    for (const entry of frontier) {
      const id = parentId(entry);
      if (id && !links.has(id)) ids.add(id);
    }
    if (!ids.size) break;
    frontier = await prisma.journalEntry.findMany({
      where: { tenantId, ledgerId, id: { in: [...ids] } },
      select: linkSelect
    });
    for (const entry of frontier) links.set(entry.id, entry);
  }

  const sources = new Map(transactions.map((item) => [item.id, item]));
  const sourceIds = new Set<string>();
  const roots = new Map<string, string>();
  for (const entry of entries) {
    let root = entry;
    const visited = new Set<string>();
    while (parentId(root)) {
      if (visited.has(root.id)) break;
      visited.add(root.id);
      const parent = links.get(parentId(root)!);
      if (!parent) break;
      root = parent;
    }
    const id = root.sourceCollectedTransactionId;
    if (!id) continue;
    roots.set(entry.id, id);
    if (!sources.has(id)) sourceIds.add(id);
  }

  if (sourceIds.size) {
    const missing = await prisma.collectedTransaction.findMany({
      where: { tenantId, ledgerId, id: { in: [...sourceIds] } },
      select: categorySelect
    });
    for (const item of missing) sources.set(item.id, item);
  }
  return new Map(
    entries.map(({ id }) => {
      const sourceId = roots.get(id);
      return [id, sourceId ? sources.get(sourceId) : undefined] as const;
    })
  );
}
