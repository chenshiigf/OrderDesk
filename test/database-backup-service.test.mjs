import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';

import {
  buildBackupFilename,
  createNamedDatabaseBackup,
  createSafeDatabaseBackup,
  rotateAutomaticBackups,
} from '../src/main/database-backup-service.ts';

function makeDatabase() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'orderdesk-backup-'));
  const sourcePath = path.join(directory, 'orders.quanto.db');
  const sqlite = new Database(sourcePath);
  sqlite.exec(
    'CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_name TEXT); INSERT INTO orders (customer_name) VALUES (\'翰禾\')'
  );
  sqlite.close();
  return { directory, sourcePath };
}

test('backup filenames contain database id; manual backup contains timestamp', () => {
  const sourcePath = 'C:\\Data\\翰禾.quanto.db';
  const now = new Date(2026, 7, 22, 14, 30, 15);
  const automatic = buildBackupFilename(sourcePath, 'auto', now);
  const manual = buildBackupFilename(sourcePath, 'manual', now);
  assert.match(automatic, /^orderdesk-[a-f0-9]{12}-auto-2026-08-22\.db$/);
  assert.match(manual, /^orderdesk-[a-f0-9]{12}-manual-20260822-143015\.db$/);
});

test('SQLite backup can be reopened, integrity-checked, and retains order data', async () => {
  const { directory, sourcePath } = makeDatabase();
  const destinationPath = path.join(directory, 'backup.db');
  const result = await createSafeDatabaseBackup(
    sourcePath,
    destinationPath,
    'takeover'
  );
  assert.equal(result.kind, 'takeover');
  assert.equal(fs.existsSync(result.path), true);
  const sqlite = new Database(result.path, { readonly: true });
  assert.equal(sqlite.pragma('integrity_check', { simple: true }), 'ok');
  assert.equal(
    sqlite.prepare('SELECT customer_name FROM orders').get().customer_name,
    '翰禾'
  );
  sqlite.close();
  assert.equal(
    fs.readdirSync(directory).some((name) => name.endsWith('.tmp')),
    false
  );
});

test('same-name backup never overwrites an existing database', async () => {
  const { directory, sourcePath } = makeDatabase();
  const destinationPath = path.join(directory, 'same.db');
  fs.writeFileSync(destinationPath, 'existing');
  const result = await createSafeDatabaseBackup(
    sourcePath,
    destinationPath,
    'manual'
  );
  assert.equal(fs.readFileSync(destinationPath, 'utf8'), 'existing');
  assert.notEqual(result.path, destinationPath);
});

test('automatic backup rotation is scoped by database id and keeps newest files', async () => {
  const { directory, sourcePath } = makeDatabase();
  const backupDirectory = path.join(directory, 'Backups');
  fs.mkdirSync(backupDirectory);
  for (let index = 0; index < 3; index += 1) {
    await createNamedDatabaseBackup(sourcePath, backupDirectory, 'auto', new Date(2026, 7, 22 + index));
  }
  const otherPath = path.join(directory, 'other.quanto.db');
  fs.copyFileSync(sourcePath, otherPath);
  await createNamedDatabaseBackup(otherPath, backupDirectory, 'auto', new Date(2026, 7, 22));

  rotateAutomaticBackups(backupDirectory, sourcePath, 2);
  const remaining = fs.readdirSync(backupDirectory);
  assert.equal(remaining.filter((name) => name.includes('-auto-')).length, 3);
  assert.equal(remaining.filter((name) => name.startsWith('orderdesk-')).length, 3);
});

