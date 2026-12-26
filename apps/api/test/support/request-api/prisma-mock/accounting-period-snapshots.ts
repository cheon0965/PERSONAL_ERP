import {
  AuditActorType,
  OpeningBalanceEquityAdjustmentKind,
  OpeningBalanceSourceKind
} from '@prisma/client';
import type { RequestPrismaMockContext } from './shared';

export function createAccountingPeriodSnapshotsPrismaMock(
  context: RequestPrismaMockContext
): Record<string, unknown> {
  const {
    state,
    findAccountingPeriod,
    findOpeningBalanceSnapshot,
    findClosingSnapshot,
    resolveAccountSubject,
    resolveAccount
  } = context;

  return {
    openingBalanceSnapshot: {
      findUnique: async (args: {
        where: {
          effectivePeriodId: string;
        };
        include?: {
          lines?: {
            include?: {
              accountSubject?: {
                select?: {
                  id?: boolean;
                  code?: boolean;
                  name?: boolean;
                  subjectKind?: boolean;
                };
              };
              fundingAccount?: {
                select?: {
                  id?: boolean;
                  name?: boolean;
                };
              };
            };
          };
        };
      }) => {
        const snapshot = findOpeningBalanceSnapshot(
          args.where.effectivePeriodId
        );

        if (!snapshot) {
          return null;
        }

        const lines = args.include?.lines
          ? state.balanceSnapshotLines
              .filter((line) => line.openingSnapshotId === snapshot.id)
              .map((line) => {
                const accountSubject = resolveAccountSubject(
                  line.accountSubjectId
                );
                const fundingAccount = line.fundingAccountId
                  ? resolveAccount(line.fundingAccountId)
                  : null;

                return {
                  ...line,
                  accountSubject: {
                    ...(args.include?.lines?.include?.accountSubject?.select?.id
                      ? { id: accountSubject?.id ?? '' }
                      : {}),
                    ...(args.include?.lines?.include?.accountSubject?.select
                      ?.code
                      ? { code: accountSubject?.code ?? '' }
                      : {}),
                    ...(args.include?.lines?.include?.accountSubject?.select
                      ?.name
                      ? { name: accountSubject?.name ?? '' }
                      : {}),
                    ...(args.include?.lines?.include?.accountSubject?.select
                      ?.subjectKind
                      ? { subjectKind: accountSubject?.subjectKind ?? 'ASSET' }
                      : {})
                  },
                  fundingAccount: fundingAccount
                    ? {
                        ...(args.include?.lines?.include?.fundingAccount?.select
                          ?.id
                          ? { id: fundingAccount.id }
                          : {}),
                        ...(args.include?.lines?.include?.fundingAccount?.select
                          ?.name
                          ? { name: fundingAccount.name }
                          : {})
                      }
                    : null
                };
              })
          : undefined;

        return {
          ...snapshot,
          ...(args.include?.lines ? { lines } : {})
        };
      },
      create: async (args: {
        data: {
          tenantId: string;
          ledgerId: string;
          effectivePeriodId: string;
          sourceKind: OpeningBalanceSourceKind;
          equityAdjustmentKind?: OpeningBalanceEquityAdjustmentKind | null;
          equityAdjustmentAmount?: number;
          createdByActorType: AuditActorType;
          createdByMembershipId: string | null;
        };
        select?: {
          sourceKind?: boolean;
        };
      }) => {
        if (state.failOpeningBalanceSnapshotCreate) {
          throw new Error('Opening balance snapshot create failed');
        }

        const period = findAccountingPeriod(args.data.effectivePeriodId);
        if (!period) {
          throw new Error('Period not found');
        }

        const created = {
          id: `opening-snapshot-${state.openingBalanceSnapshots.length + 1}`,
          tenantId: args.data.tenantId,
          ledgerId: args.data.ledgerId,
          effectivePeriodId: args.data.effectivePeriodId,
          sourceKind: args.data.sourceKind,
          equityAdjustmentKind: args.data.equityAdjustmentKind ?? null,
          equityAdjustmentAmount: args.data.equityAdjustmentAmount ?? 0,
          createdAt: new Date(),
          createdByActorType: args.data.createdByActorType,
          createdByMembershipId: args.data.createdByMembershipId
        };

        state.openingBalanceSnapshots.push(created);

        if (args.select?.sourceKind) {
          return {
            sourceKind: created.sourceKind
          };
        }

        return created;
      },
      deleteMany: async (args: {
        where?: {
          id?: string;
          tenantId?: string;
          ledgerId?: string;
          effectivePeriodId?: string;
        };
      }) => {
        const deletedSnapshotIds = state.openingBalanceSnapshots
          .filter((candidate) => {
            const matchesId = !args.where?.id || candidate.id === args.where.id;
            const matchesTenant =
              !args.where?.tenantId ||
              candidate.tenantId === args.where.tenantId;
            const matchesLedger =
              !args.where?.ledgerId ||
              candidate.ledgerId === args.where.ledgerId;
            const matchesPeriod =
              !args.where?.effectivePeriodId ||
              candidate.effectivePeriodId === args.where.effectivePeriodId;

            return matchesId && matchesTenant && matchesLedger && matchesPeriod;
          })
          .map((candidate) => candidate.id);

        state.openingBalanceSnapshots = state.openingBalanceSnapshots.filter(
          (candidate) => !deletedSnapshotIds.includes(candidate.id)
        );
        state.balanceSnapshotLines = state.balanceSnapshotLines.filter(
          (candidate) =>
            !deletedSnapshotIds.includes(candidate.openingSnapshotId ?? '')
        );

        return {
          count: deletedSnapshotIds.length
        };
      }
    },
    closingSnapshot: {
      findUnique: async (args: {
        where: {
          periodId: string;
        };
        select?: {
          id?: boolean;
          totalAssetAmount?: boolean;
          totalLiabilityAmount?: boolean;
          totalEquityAmount?: boolean;
          periodPnLAmount?: boolean;
        };
        include?: {
          lines?: {
            include?: {
              accountSubject?: {
                select?: {
                  code?: boolean;
                  name?: boolean;
                  subjectKind?: boolean;
                };
              };
              fundingAccount?: {
                select?: {
                  name?: boolean;
                };
              };
            };
          };
        };
      }) => {
        const snapshot = findClosingSnapshot(args.where.periodId);

        if (!snapshot) {
          return null;
        }

        if (args.select) {
          return {
            ...(args.select.id ? { id: snapshot.id } : {}),
            ...(args.select.totalAssetAmount
              ? { totalAssetAmount: snapshot.totalAssetAmount }
              : {}),
            ...(args.select.totalLiabilityAmount
              ? { totalLiabilityAmount: snapshot.totalLiabilityAmount }
              : {}),
            ...(args.select.totalEquityAmount
              ? { totalEquityAmount: snapshot.totalEquityAmount }
              : {}),
            ...(args.select.periodPnLAmount
              ? { periodPnLAmount: snapshot.periodPnLAmount }
              : {})
          };
        }

        const lines = args.include?.lines
          ? state.balanceSnapshotLines
              .filter((line) => line.closingSnapshotId === snapshot.id)
              .map((line) => {
                const accountSubject = resolveAccountSubject(
                  line.accountSubjectId
                );
                const fundingAccount = line.fundingAccountId
                  ? resolveAccount(line.fundingAccountId)
                  : null;

                return {
                  ...line,
                  accountSubject: {
                    ...(args.include?.lines?.include?.accountSubject?.select
                      ?.code
                      ? { code: accountSubject?.code ?? '' }
                      : {}),
                    ...(args.include?.lines?.include?.accountSubject?.select
                      ?.name
                      ? { name: accountSubject?.name ?? '' }
                      : {}),
                    ...(args.include?.lines?.include?.accountSubject?.select
                      ?.subjectKind
                      ? { subjectKind: accountSubject?.subjectKind ?? 'ASSET' }
                      : {})
                  },
                  fundingAccount: fundingAccount
                    ? {
                        ...(args.include?.lines?.include?.fundingAccount?.select
                          ?.name
                          ? { name: fundingAccount.name }
                          : {})
                      }
                    : null
                };
              })
          : undefined;

        return {
          ...snapshot,
          ...(args.include?.lines ? { lines } : {})
        };
      },
      create: async (args: {
        data: {
          tenantId: string;
          ledgerId: string;
          periodId: string;
          lockedAt: Date;
          totalAssetAmount: number;
          totalLiabilityAmount: number;
          totalEquityAmount: number;
          periodPnLAmount: number;
        };
      }) => {
        const created = {
          id: `closing-snapshot-${state.closingSnapshots.length + 1}`,
          tenantId: args.data.tenantId,
          ledgerId: args.data.ledgerId,
          periodId: args.data.periodId,
          lockedAt: new Date(String(args.data.lockedAt)),
          totalAssetAmount: args.data.totalAssetAmount,
          totalLiabilityAmount: args.data.totalLiabilityAmount,
          totalEquityAmount: args.data.totalEquityAmount,
          periodPnLAmount: args.data.periodPnLAmount,
          createdAt: new Date()
        };

        state.closingSnapshots.push(created);
        return created;
      },
      deleteMany: async (args: {
        where?: {
          tenantId?: string;
          ledgerId?: string;
          periodId?: string;
        };
      }) => {
        const deletedSnapshotIds = state.closingSnapshots
          .filter((candidate) => {
            const matchesTenant =
              !args.where?.tenantId ||
              candidate.tenantId === args.where.tenantId;
            const matchesLedger =
              !args.where?.ledgerId ||
              candidate.ledgerId === args.where.ledgerId;
            const matchesPeriod =
              !args.where?.periodId ||
              candidate.periodId === args.where.periodId;

            return matchesTenant && matchesLedger && matchesPeriod;
          })
          .map((candidate) => candidate.id);

        state.closingSnapshots = state.closingSnapshots.filter(
          (candidate) => !deletedSnapshotIds.includes(candidate.id)
        );
        state.balanceSnapshotLines = state.balanceSnapshotLines.filter(
          (candidate) =>
            !deletedSnapshotIds.includes(candidate.closingSnapshotId ?? '')
        );
        state.carryForwardRecords = state.carryForwardRecords.filter(
          (candidate) =>
            !deletedSnapshotIds.includes(candidate.sourceClosingSnapshotId)
        );

        return {
          count: deletedSnapshotIds.length
        };
      }
    },
    balanceSnapshotLine: {
      count: async (args: {
        where?: {
          fundingAccountId?: string | null;
          OR?: Array<{
            openingSnapshot?: {
              is?: {
                tenantId?: string;
                ledgerId?: string;
              };
            };
            closingSnapshot?: {
              is?: {
                tenantId?: string;
                ledgerId?: string;
              };
            };
          }>;
        };
      }) => {
        return state.balanceSnapshotLines.filter((line) => {
          const matchesFundingAccount =
            args.where?.fundingAccountId === undefined ||
            line.fundingAccountId === args.where.fundingAccountId;
          const matchesWorkspace =
            !args.where?.OR ||
            args.where.OR.some((relationFilter) => {
              if (relationFilter.openingSnapshot?.is) {
                const snapshot = line.openingSnapshotId
                  ? state.openingBalanceSnapshots.find(
                      (candidate) => candidate.id === line.openingSnapshotId
                    )
                  : null;

                return (
                  snapshot &&
                  (!relationFilter.openingSnapshot.is.tenantId ||
                    snapshot.tenantId ===
                      relationFilter.openingSnapshot.is.tenantId) &&
                  (!relationFilter.openingSnapshot.is.ledgerId ||
                    snapshot.ledgerId ===
                      relationFilter.openingSnapshot.is.ledgerId)
                );
              }

              if (relationFilter.closingSnapshot?.is) {
                const snapshot = line.closingSnapshotId
                  ? state.closingSnapshots.find(
                      (candidate) => candidate.id === line.closingSnapshotId
                    )
                  : null;

                return (
                  snapshot &&
                  (!relationFilter.closingSnapshot.is.tenantId ||
                    snapshot.tenantId ===
                      relationFilter.closingSnapshot.is.tenantId) &&
                  (!relationFilter.closingSnapshot.is.ledgerId ||
                    snapshot.ledgerId ===
                      relationFilter.closingSnapshot.is.ledgerId)
                );
              }

              return false;
            });

          return matchesFundingAccount && matchesWorkspace;
        }).length;
      },
      findMany: async (args: {
        where?: {
          openingSnapshotId?: string;
          closingSnapshotId?: string;
          fundingAccountId?: string | null;
          OR?: Array<{
            openingSnapshot?: {
              is?: {
                tenantId?: string;
                ledgerId?: string;
              };
            };
            closingSnapshot?: {
              is?: {
                tenantId?: string;
                ledgerId?: string;
              };
            };
          }>;
        };
        select?: {
          id?: boolean;
        };
        include?: {
          accountSubject?: {
            select?: {
              code?: boolean;
              name?: boolean;
              subjectKind?: boolean;
            };
          };
          fundingAccount?: {
            select?: {
              name?: boolean;
            };
          };
        };
        take?: number;
      }) => {
        let items = state.balanceSnapshotLines.filter((line) => {
          const matchesOpeningSnapshot =
            !args.where?.openingSnapshotId ||
            line.openingSnapshotId === args.where.openingSnapshotId;
          const matchesClosingSnapshot =
            !args.where?.closingSnapshotId ||
            line.closingSnapshotId === args.where.closingSnapshotId;
          const matchesFundingAccount =
            args.where?.fundingAccountId === undefined ||
            line.fundingAccountId === args.where.fundingAccountId;
          const matchesWorkspace =
            !args.where?.OR ||
            args.where.OR.some((relationFilter) => {
              if (relationFilter.openingSnapshot?.is) {
                const snapshot = line.openingSnapshotId
                  ? state.openingBalanceSnapshots.find(
                      (candidate) => candidate.id === line.openingSnapshotId
                    )
                  : null;

                return (
                  snapshot &&
                  (!relationFilter.openingSnapshot.is.tenantId ||
                    snapshot.tenantId ===
                      relationFilter.openingSnapshot.is.tenantId) &&
                  (!relationFilter.openingSnapshot.is.ledgerId ||
                    snapshot.ledgerId ===
                      relationFilter.openingSnapshot.is.ledgerId)
                );
              }

              if (relationFilter.closingSnapshot?.is) {
                const snapshot = line.closingSnapshotId
                  ? state.closingSnapshots.find(
                      (candidate) => candidate.id === line.closingSnapshotId
                    )
                  : null;

                return (
                  snapshot &&
                  (!relationFilter.closingSnapshot.is.tenantId ||
                    snapshot.tenantId ===
                      relationFilter.closingSnapshot.is.tenantId) &&
                  (!relationFilter.closingSnapshot.is.ledgerId ||
                    snapshot.ledgerId ===
                      relationFilter.closingSnapshot.is.ledgerId)
                );
              }

              return false;
            });

          return (
            matchesOpeningSnapshot &&
            matchesClosingSnapshot &&
            matchesFundingAccount &&
            matchesWorkspace
          );
        });

        if (args.take !== undefined) {
          items = items.slice(0, args.take);
        }

        if (args.select) {
          return items.map((line) => ({
            ...(args.select?.id ? { id: line.id } : {})
          }));
        }

        return items.map((line) => {
          const accountSubject = resolveAccountSubject(line.accountSubjectId);
          const fundingAccount = line.fundingAccountId
            ? resolveAccount(line.fundingAccountId)
            : null;

          return {
            ...line,
            ...(args.include?.accountSubject
              ? {
                  accountSubject: {
                    ...(args.include.accountSubject.select?.code
                      ? { code: accountSubject?.code ?? '' }
                      : {}),
                    ...(args.include.accountSubject.select?.name
                      ? { name: accountSubject?.name ?? '' }
                      : {}),
                    ...(args.include.accountSubject.select?.subjectKind
                      ? { subjectKind: accountSubject?.subjectKind ?? 'ASSET' }
                      : {})
                  }
                }
              : {}),
            ...(args.include?.fundingAccount
              ? {
                  fundingAccount: fundingAccount
                    ? {
                        ...(args.include.fundingAccount.select?.name
                          ? { name: fundingAccount.name }
                          : {})
                      }
                    : null
                }
              : {})
          };
        });
      },
      createMany: async (args: {
        data: Array<{
          id?: string;
          snapshotKind: 'OPENING' | 'CLOSING';
          openingSnapshotId?: string | null;
          closingSnapshotId?: string | null;
          accountSubjectId: string;
          fundingAccountId?: string | null;
          balanceAmount: number;
        }>;
      }) => {
        for (const line of args.data) {
          state.balanceSnapshotLines.push({
            id:
              line.id ??
              `balance-snapshot-line-${state.balanceSnapshotLines.length + 1}`,
            snapshotKind: line.snapshotKind,
            openingSnapshotId: line.openingSnapshotId ?? null,
            closingSnapshotId: line.closingSnapshotId ?? null,
            accountSubjectId: line.accountSubjectId,
            fundingAccountId: line.fundingAccountId ?? null,
            balanceAmount: line.balanceAmount
          });
        }

        return {
          count: args.data.length
        };
      },
      deleteMany: async (args: {
        where?: {
          openingSnapshotId?: string;
          closingSnapshotId?: string;
        };
      }) => {
        const beforeCount = state.balanceSnapshotLines.length;
        state.balanceSnapshotLines = state.balanceSnapshotLines.filter(
          (candidate) => {
            const matchesOpeningSnapshot =
              !args.where?.openingSnapshotId ||
              candidate.openingSnapshotId === args.where.openingSnapshotId;
            const matchesClosingSnapshot =
              !args.where?.closingSnapshotId ||
              candidate.closingSnapshotId === args.where.closingSnapshotId;

            return !(matchesOpeningSnapshot && matchesClosingSnapshot);
          }
        );

        return {
          count: beforeCount - state.balanceSnapshotLines.length
        };
      }
    }
  };
}
