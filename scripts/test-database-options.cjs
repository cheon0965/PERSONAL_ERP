const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const root = require('../package.json');
const api = require('../apps/api/package.json');

test('database scripts forward options through both npm workspaces', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'personal-erp-args-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const apiDir = path.join(dir, 'apps', 'api');
  fs.mkdirSync(apiDir, { recursive: true });

  const cases = {
    'backfill:accounting-master-data': ['--apply'],
    'audit:posting-integrity': ['--fail-on-findings'],
    'audit:accounting-integrity': [
      '--ledger-id',
      'fixture',
      '--fail-on-findings',
      '--report',
      'review file.json'
    ],
    'repair:accounting-integrity': [
      '--reason',
      '마감 자료 재검증',
      '--confirm-official-snapshot-rewrite'
    ]
  };
  const scripts = {};
  const apiScripts = {};
  for (const suffix of Object.keys(cases)) {
    const command = 'db:' + suffix;
    const nested = 'prisma:' + suffix;
    scripts[command] = root.scripts[command];
    // Substitute an argv recorder for the database entry point. Preserve its fixed flags.
    const match = api.scripts[nested].match(/ tsx prisma\/[\w-]+\.ts(.*)$/);
    assert.ok(match, nested);
    apiScripts[nested] = 'node argv.cjs' + match[1];
  }

  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: 'args-test',
      private: true,
      workspaces: ['apps/api'],
      scripts
    }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(apiDir, 'package.json'),
    JSON.stringify({
      name: api.name,
      version: api.version,
      scripts: apiScripts
    }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(apiDir, 'argv.cjs'),
    'console.log(JSON.stringify(process.argv.slice(2)))',
    'utf8'
  );

  for (const [suffix, flags] of Object.entries(cases)) {
    const result = spawnSync(
      process.execPath,
      [
        process.env.npm_execpath,
        'run',
        '--silent',
        'db:' + suffix,
        '--',
        ...flags
      ],
      { cwd: dir, encoding: 'utf8' }
    );
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    assert.deepEqual(
      JSON.parse(result.stdout),
      suffix.startsWith('repair:') ? ['--apply', ...flags] : flags,
      suffix
    );
  }
});
