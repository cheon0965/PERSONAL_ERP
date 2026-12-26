import { Reflector } from '@nestjs/core';

// 계정 복구·사업장 전환과 전역 관리 명령은 선택 중인 장부에 종속되지 않는다.
// 테넌트를 직접 지정하는 명령은 대상 사업장을 별도로 검사한다.
export const WorkspaceWriteScope = Reflector.createDecorator<
  'account' | 'system' | 'workspace'
>();

export function canWriteWorkspace(
  tenant: { status: string },
  ledger: { status: string; baseCurrency: string } | null
): boolean {
  return (
    (tenant.status === 'ACTIVE' || tenant.status === 'TRIAL') &&
    ledger?.status === 'ACTIVE' &&
    ledger.baseCurrency === 'KRW'
  );
}
