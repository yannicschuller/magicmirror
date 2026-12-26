import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-backup-'));
process.env.DATA_DIR = dir;
const { createArchive, readBackupConfig, BACKUP_DIR } = await import('../src/backup.js');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const write = (name, content) => {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  fs.writeFileSync(path.join(dir, name), content);
};
const general = { timezone: 'Europe/Berlin' };
const leftovers = () => fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.tmp'));

// A "tar" that writes the real archive and then ends like GNU tar does when a file changed
// while it was read (exit code 1) or on a real error (2).
function withTar(code, fn) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-tar-'));
  const real = execFileSync('sh', ['-c', 'command -v tar']).toString().trim();
  fs.writeFileSync(path.join(bin, 'tar'), `#!/bin/sh\n${real} "$@" || exit 2\ncase "$1" in -c*) exit ${code} ;; esac\n`, { mode: 0o755 });
  const old = process.env.PATH;
  process.env.PATH = `${bin}:${old}`;
  return fn().finally(() => {
    process.env.PATH = old;
    fs.rmSync(bin, { recursive: true, force: true });
  });
}

test('the archive holds the data, but no backups, caches or notes of the updater', async () => {
  write('config.json', '{"general":{"name":"Flur"}}');
  write('push/tasks.json', '[]');
  write('aircraft-db.csv.gz', 'x');
  write('.updater-hold', 'x');
  write('.updater-rollback.json', '{}');
  write('.session-secret', 's');
  const { name, file } = await createArchive(general);
  const files = execFileSync('tar', ['-tzf', file]).toString().split('\n');
  assert.ok(files.includes('./config.json') && files.includes('./push/tasks.json') && files.includes('./.session-secret'));
  assert.equal(files.some((f) => /updater|aircraft|backups/.test(f)), false);
  assert.deepEqual(await readBackupConfig(name), { general: { name: 'Flur' } });
});

test('a file that changes during the backup does not make it fail', async () => {
  const { name } = await withTar(1, () => createArchive(general));
  assert.deepEqual(await readBackupConfig(name), { general: { name: 'Flur' } });
  assert.deepEqual(leftovers(), []);
});

test('a failed backup leaves no unfinished archive behind', async () => {
  const before = fs.readdirSync(BACKUP_DIR).length;
  await assert.rejects(withTar(2, () => createArchive(general)));
  assert.equal(fs.readdirSync(BACKUP_DIR).length, before);
});
