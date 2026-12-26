import { parseArgs } from 'node:util';

type DatabaseCommand = 'accounting' | 'posting' | 'backfill';

export function parseDatabaseOptions(
  command: DatabaseCommand,
  args = process.argv.slice(2)
) {
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    options: {
      'ledger-id': { type: 'string' },
      report: { type: 'string' },
      ...(command !== 'posting' && { apply: { type: 'boolean' as const } }),
      ...(command !== 'backfill' && {
        'fail-on-findings': { type: 'boolean' as const }
      }),
      ...(command === 'accounting' && {
        reason: { type: 'string' as const },
        'confirm-official-snapshot-rewrite': { type: 'boolean' as const }
      })
    }
  });
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    if (seen.has(token.name))
      throw new Error(`--${token.name} 옵션이 중복되었습니다.`);
    seen.add(token.name);
    if (
      token.value !== undefined &&
      (!token.value.trim() || token.value.trim().startsWith('--'))
    ) {
      throw new Error(`--${token.name} 옵션에 값을 입력하세요.`);
    }
  }

  if (
    command === 'accounting' &&
    values.apply &&
    (!values.reason || !values['confirm-official-snapshot-rewrite'])
  ) {
    throw new Error(
      '복구 적용에는 --reason과 --confirm-official-snapshot-rewrite가 필요합니다.'
    );
  }
  return {
    ledgerId: values['ledger-id']?.trim(),
    reportPath: values.report?.trim(),
    reason:
      typeof values.reason === 'string' ? values.reason.trim() : undefined,
    apply: values.apply === true,
    failOnFindings: values['fail-on-findings'] === true
  };
}
