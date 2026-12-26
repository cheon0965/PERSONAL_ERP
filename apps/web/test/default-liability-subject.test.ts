import assert from 'node:assert/strict';
import test from 'node:test';
import {
  defaultLiabilitySubjectId,
  editLiabilitySubjectField
} from '../src/features/liabilities/default-liability-subject';
import { mockAccountSubjects } from '../src/features/reference-data/model/reference-data.mock';

test('new loans select borrowings even when card payable appears first', () => {
  assert.equal(defaultLiabilitySubjectId(mockAccountSubjects), 'as-2200');
});

test('missing, conflicting or inactive borrowings never default to card payable', () => {
  const card = mockAccountSubjects.find((subject) => subject.code === '2100')!;
  const loan = mockAccountSubjects.find((subject) => subject.code === '2200')!;
  assert.equal(defaultLiabilitySubjectId([card]), '');
  assert.equal(
    defaultLiabilitySubjectId([card, { ...loan, isActive: false }]),
    ''
  );
  assert.equal(
    defaultLiabilitySubjectId([card, { ...loan, isSystem: false }]),
    ''
  );
  assert.equal(
    defaultLiabilitySubjectId([card, { ...loan, name: '기타 미지급금' }]),
    ''
  );
});

test('legacy agreements can keep an unassigned subject when editing other fields', () => {
  assert.deepEqual(
    editLiabilitySubjectField({ liabilityAccountSubjectId: null }),
    {
      value: '',
      required: false
    }
  );

  for (const id of ['as-2100', 'as-2200', 'custom']) {
    assert.deepEqual(
      editLiabilitySubjectField({ liabilityAccountSubjectId: id }),
      {
        value: id,
        required: true
      }
    );
  }
});
