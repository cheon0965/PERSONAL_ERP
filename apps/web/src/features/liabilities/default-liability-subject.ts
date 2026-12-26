import type {
  AccountSubjectItem,
  LiabilityAgreementItem
} from '@personal-erp/contracts';

export function defaultLiabilitySubjectId(subjects: AccountSubjectItem[]) {
  // 표준 계정이 없는 기존 장부는 신규 계약 저장 시 서버가 생성한다.
  return (
    subjects.find(
      (subject) =>
        subject.code === '2200' &&
        subject.name === '차입금' &&
        subject.subjectKind === 'LIABILITY' &&
        subject.statementType === 'BALANCE_SHEET' &&
        subject.normalSide === 'CREDIT' &&
        subject.isSystem &&
        subject.isActive
    )?.id ?? ''
  );
}

// 기존 계약의 미지정 상태는 원금 상환 전까지 유지할 수 있다.
export function editLiabilitySubjectField(
  agreement: Pick<LiabilityAgreementItem, 'liabilityAccountSubjectId'>
) {
  const value = agreement.liabilityAccountSubjectId ?? '';
  return { value, required: Boolean(value) };
}
