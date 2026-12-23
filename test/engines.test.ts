import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { launchCommand } from '../desktop/main/engines.ts';

test('Windows CLI discovery finds codex.exe on PATH', t => {
  const directory = mkdtempSync(join(tmpdir(), 'relay-engines-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const executable = join(directory, 'codex.exe');
  writeFileSync(executable, '', { mode: 0o755 });
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  t.after(() => Object.defineProperty(process, 'platform', platform));
  Object.defineProperty(process, 'platform', { value: 'win32' });

  assert.deepEqual(launchCommand('codex', [directory]), {
    path: executable,
    args: ['app-server'],
  });
});
