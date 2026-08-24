import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';

import {
  assertValidOrderDeskBackup,
  buildBackupFilename,
  createNamedDatabaseBackup,
  createSafeDatabaseBackup,
  deleteDatabaseBackup,
  getLatestManualDatabaseBackup,
  isValidOrderDeskBackup,
  listRecentDatabaseBackups,
  restoreDatabaseBackup,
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

function makeOrderDeskDatabase() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'orderdesk-restore-'));
  const sourcePath = path.join(directory, 'orders.quanto.db');
  const sqlite = new Database(sourcePath);
  sqlite.exec(`
    CREATE TABLE orders (
      id INTEGER PRIMARY KEY,
      customer_name TEXT NOT NULL,
      order_date TEXT NOT NULL,
      total_boxes INTEGER NOT NULL,
      total_amount_fen INTEGER NOT NULL,
      status TEXT NOT NULL,
      note TEXT,
      excel_path TEXT NOT NULL
    );
    CREATE TABLE order_transactions (
      id INTEGER PRIMARY KEY,
      order_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      amount_fen INTEGER NOT NULL
    );
    CREATE TABLE order_status_history (
      id INTEGER PRIMARY KEY,
      order_id INTEGER NOT NULL,
      from_status TEXT,
      to_status TEXT NOT NULL
    );
    INSERT INTO orders (
      customer_name, order_date, total_boxes, total_amount_fen,
      status, note, excel_path
    ) VALUES ('翰禾', '2026-08-22', 32, 340400, 'PENDING_PAYMENT', '原始备注', 'C:/orders/2026-08-22.xlsx');
    INSERT INTO order_transactions (order_id, type, amount_fen)
      VALUES (1, 'PAYMENT', 100000), (1, 'DEDUCTION', 5000);
    INSERT INTO order_status_history (order_id, from_status, to_status)
      VALUES (1, 'PENDING_CONFIRMATION', 'PENDING_PAYMENT');
  `);
  sqlite.close();
  return { directory, sourcePath };
}

test('backup filenames contain database id; manual backup contains timestamp', () => {
  const sourcePath = 'C:\\Data\\翰禾.quanto.db';
  const now = new Date(2026, 7, 22, 14, 30, 15);
  const automatic = buildBackupFilename(sourcePath, 'auto', now);
  const manual = buildBackupFilename(sourcePath, 'manual', now);
  const beforeRestore = buildBackupFilename(sourcePath, 'before-restore', now);
  assert.match(automatic, /^orderdesk-[a-f0-9]{12}-auto-2026-08-22\.db$/);
  assert.equal(manual, '订单工作台-2026-08-22-1430.odbak');
  assert.match(
    beforeRestore,
    /^orderdesk-[a-f0-9]{12}-before-restore-20260822-143015\.db$/
  );
});

test('manual .odbak backup can be reopened and validated as an OrderDesk database', async () => {
  const { directory, sourcePath } = makeOrderDeskDatabase();
  const result = await createNamedDatabaseBackup(
    sourcePath,
    path.join(directory, 'Backups'),
    'manual',
    new Date(2026, 7, 22, 14, 30, 15)
  );
  assert.match(result.path, /订单工作台-2026-08-22-1430\.odbak$/);
  const recent = listRecentDatabaseBackups(path.join(directory, 'Backups'));
  assert.equal(recent[0].path, result.path);
  assert.equal(recent[0].kind, 'manual');
  assert.equal(isValidOrderDeskBackup(result.path), true);
  assert.doesNotThrow(() => assertValidOrderDeskBackup(result.path));
  const sqlite = new Database(result.path, { readonly: true });
  assert.equal(
    sqlite.prepare('SELECT customer_name FROM orders WHERE id = 1').get().customer_name,
    '翰禾'
  );
  sqlite.close();
});

test('recent backup list recognizes user-visible names, sorts by time, and limits to five without type priority', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'orderdesk-recent-backups-'));
  const backupDirectory = path.join(directory, 'Backups');
  fs.mkdirSync(backupDirectory);

  const entries = [
    {
      name: '订单工作台-2026-08-01-0900.odbak',
      size: 1024,
      time: new Date(2026, 7, 1, 9, 0),
    },
    ...Array.from({ length: 6 }, (_, index) => ({
      name: `orderdesk-abcdef123456-before-restore-2026080${index + 2}-090000.db`,
      size: 2048 + index,
      time: new Date(2026, 7, index + 2, 9, 0),
    })),
  ];
  for (const entry of entries) {
    const filePath = path.join(backupDirectory, entry.name);
    fs.writeFileSync(filePath, Buffer.alloc(entry.size));
    fs.utimesSync(filePath, entry.time, entry.time);
  }
  fs.writeFileSync(path.join(backupDirectory, 'orderdesk-abcdef123456-auto-2026-08-08.db'), 'auto');
  fs.writeFileSync(path.join(backupDirectory, 'unrelated.sqlite'), 'other');

  const recent = listRecentDatabaseBackups(backupDirectory);
  assert.equal(recent.length, 5);
  assert.equal(recent[0].filename, 'orderdesk-abcdef123456-before-restore-20260807-090000.db');
  assert.equal(recent.at(-1).filename, 'orderdesk-abcdef123456-before-restore-20260803-090000.db');
  assert.equal(recent.filter((backup) => backup.kind === 'before-restore').length, 5);
  assert.equal(recent.some((backup) => backup.kind === 'manual'), false);
  assert.equal(
    getLatestManualDatabaseBackup(backupDirectory).sizeBytes,
    1024
  );
  assert.equal(recent.some((backup) => backup.filename.includes('-auto-')), false);
  assert.equal(recent.some((backup) => backup.filename === 'unrelated.sqlite'), false);
});

test('empty or missing backup directory returns an empty recent backup list', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'orderdesk-empty-backups-'));
  const emptyDirectory = path.join(directory, 'empty');
  fs.mkdirSync(emptyDirectory);
  assert.deepEqual(listRecentDatabaseBackups(emptyDirectory), []);
  assert.deepEqual(
    listRecentDatabaseBackups(path.join(directory, 'missing')),
    []
  );
});

test('unreadable backup directory reports a recoverable listing error', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'orderdesk-invalid-backups-'));
  const filePath = path.join(directory, 'not-a-directory');
  fs.writeFileSync(filePath, 'not a directory');
  assert.throws(() => listRecentDatabaseBackups(filePath), /备份目录/);
});

test('deletes a manual backup and refreshes the latest manual backup result', async () => {
  const { directory, sourcePath } = makeOrderDeskDatabase();
  const backupDirectory = path.join(directory, 'Backups');
  const older = await createNamedDatabaseBackup(
    sourcePath,
    backupDirectory,
    'manual',
    new Date(2026, 7, 1, 9, 0)
  );
  const newer = await createNamedDatabaseBackup(
    sourcePath,
    backupDirectory,
    'manual',
    new Date(2026, 7, 2, 9, 0)
  );

  const deleted = deleteDatabaseBackup(older.path, backupDirectory, sourcePath);
  assert.equal(deleted.kind, 'manual');
  assert.equal(fs.existsSync(older.path), false);
  assert.deepEqual(
    listRecentDatabaseBackups(backupDirectory).map((backup) => backup.path),
    [newer.path]
  );
});

test('deletes a before-restore backup without changing other files', async () => {
  const { directory, sourcePath } = makeOrderDeskDatabase();
  const backupDirectory = path.join(directory, 'Backups');
  const beforeRestore = await createNamedDatabaseBackup(
    sourcePath,
    backupDirectory,
    'before-restore',
    new Date(2026, 7, 2, 9, 0)
  );
  const unrelatedPath = path.join(backupDirectory, 'unrelated.db');
  fs.writeFileSync(unrelatedPath, 'keep');

  const deleted = deleteDatabaseBackup(
    beforeRestore.path,
    backupDirectory,
    sourcePath
  );
  assert.equal(deleted.kind, 'before-restore');
  assert.equal(fs.existsSync(beforeRestore.path), false);
  assert.equal(fs.existsSync(unrelatedPath), true);
});

test('deleting a missing, escaped, unrelated, or active file fails safely', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'orderdesk-delete-backup-'));
  const backupDirectory = path.join(directory, 'Backups');
  fs.mkdirSync(backupDirectory);
  const activePath = path.join(backupDirectory, '订单工作台-2026-08-03-0900.odbak');
  fs.writeFileSync(activePath, 'active');

  assert.throws(
    () =>
      deleteDatabaseBackup(
        path.join(backupDirectory, '订单工作台-2026-08-03-1000.odbak'),
        backupDirectory,
        activePath
      ),
    /不存在/
  );

  const outsidePath = path.join(directory, 'outside.odbak');
  fs.writeFileSync(outsidePath, 'outside');
  const escapedPath = `${backupDirectory}${path.sep}..${path.sep}outside.odbak`;
  assert.throws(
    () =>
      deleteDatabaseBackup(
        escapedPath,
        backupDirectory,
        activePath
      ),
    /备份目录/
  );
  assert.equal(fs.existsSync(outsidePath), true);

  const unrelatedPath = path.join(backupDirectory, 'unrelated.db');
  fs.writeFileSync(unrelatedPath, 'unrelated');
  assert.throws(
    () => deleteDatabaseBackup(unrelatedPath, backupDirectory, activePath),
    /手动备份或恢复前保护/
  );
  assert.equal(fs.existsSync(unrelatedPath), true);

  const excelPath = path.join(backupDirectory, '订单原件.xlsx');
  fs.writeFileSync(excelPath, 'excel');
  assert.throws(
    () => deleteDatabaseBackup(excelPath, backupDirectory, activePath),
    /手动备份或恢复前保护/
  );
  assert.equal(fs.existsSync(excelPath), true);

  assert.throws(
    () => deleteDatabaseBackup(activePath, backupDirectory, activePath),
    /当前正在使用/
  );
  assert.equal(fs.existsSync(activePath), true);
});

test('after all manual backups are deleted, before-restore does not count as manual', async () => {
  const { directory, sourcePath } = makeOrderDeskDatabase();
  const backupDirectory = path.join(directory, 'Backups');
  const manual = await createNamedDatabaseBackup(
    sourcePath,
    backupDirectory,
    'manual',
    new Date(2026, 7, 3, 9, 0)
  );
  const beforeRestore = await createNamedDatabaseBackup(
    sourcePath,
    backupDirectory,
    'before-restore',
    new Date(2026, 7, 3, 10, 0)
  );

  deleteDatabaseBackup(manual.path, backupDirectory, sourcePath);
  const recent = listRecentDatabaseBackups(backupDirectory);
  assert.deepEqual(recent.map((backup) => backup.path), [beforeRestore.path]);
  assert.equal(recent.some((backup) => backup.kind === 'manual'), false);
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

test('valid .odbak restores orders, transactions, status history, notes, and Excel path', async () => {
  const { directory, sourcePath } = makeOrderDeskDatabase();
  const backupDirectory = path.join(directory, 'Backups');
  const backup = await createNamedDatabaseBackup(
    sourcePath,
    backupDirectory,
    'manual',
    new Date(2026, 7, 23, 17, 14, 20)
  );

  const sqlite = new Database(sourcePath);
  sqlite
    .prepare(
      "UPDATE orders SET customer_name = '已修改', note = '错误修改', excel_path = 'C:/changed.xlsx' WHERE id = 1"
    )
    .run();
  sqlite.prepare('DELETE FROM order_transactions').run();
  sqlite.prepare('DELETE FROM order_status_history').run();
  sqlite.close();

  const result = await restoreDatabaseBackup(
    backup.path,
    sourcePath,
    backupDirectory,
    { now: new Date(2026, 7, 23, 17, 15, 0) }
  );
  assert.equal(result.path, sourcePath);
  assert.equal(fs.existsSync(result.beforeRestoreBackupPath), true);

  const restored = new Database(sourcePath, { readonly: true });
  assert.deepEqual(
    restored.prepare('SELECT customer_name, note, excel_path FROM orders WHERE id = 1').get(),
    {
      customer_name: '翰禾',
      note: '原始备注',
      excel_path: 'C:/orders/2026-08-22.xlsx',
    }
  );
  assert.equal(
    restored.prepare('SELECT type, amount_fen FROM order_transactions ORDER BY id').all().length,
    2
  );
  assert.equal(
    restored.prepare('SELECT to_status FROM order_status_history WHERE order_id = 1').get().to_status,
    'PENDING_PAYMENT'
  );
  restored.close();
});

test('valid legacy .db backup is also accepted as a restore source', async () => {
  const { directory, sourcePath } = makeOrderDeskDatabase();
  const backupDirectory = path.join(directory, 'Backups');
  const legacyBackupPath = path.join(backupDirectory, 'orderdesk-legacy.db');
  const legacyBackup = await createSafeDatabaseBackup(
    sourcePath,
    legacyBackupPath,
    'takeover'
  );

  const sqlite = new Database(sourcePath);
  sqlite.prepare("UPDATE orders SET customer_name = '已修改' WHERE id = 1").run();
  sqlite.close();

  await restoreDatabaseBackup(legacyBackup.path, sourcePath, backupDirectory);
  const restored = new Database(sourcePath, { readonly: true });
  assert.equal(
    restored.prepare('SELECT customer_name FROM orders WHERE id = 1').get().customer_name,
    '翰禾'
  );
  restored.close();
});

test('non-SQLite, corrupt, and unrelated SQLite files are rejected as restore sources', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'orderdesk-invalid-backup-'));
  const textPath = path.join(directory, 'not-a-database.odbak');
  fs.writeFileSync(textPath, 'not sqlite');
  assert.equal(isValidOrderDeskBackup(textPath), false);
  assert.throws(() => assertValidOrderDeskBackup(textPath), /SQLite/);

  const unrelatedPath = path.join(directory, 'unrelated.db');
  const unrelated = new Database(unrelatedPath);
  unrelated.exec('CREATE TABLE unrelated (id INTEGER PRIMARY KEY)');
  unrelated.close();
  assert.equal(isValidOrderDeskBackup(unrelatedPath), false);
  assert.throws(() => assertValidOrderDeskBackup(unrelatedPath), /订单工作台/);

  const corruptPath = path.join(directory, 'corrupt.db');
  fs.writeFileSync(corruptPath, Buffer.alloc(128, 0));
  assert.equal(isValidOrderDeskBackup(corruptPath), false);
  assert.throws(() => assertValidOrderDeskBackup(corruptPath));
});

test('before-restore backup failure leaves the current database unchanged', async () => {
  const { directory, sourcePath } = makeOrderDeskDatabase();
  const backupSourceDirectory = path.join(directory, 'source-backups');
  const backup = await createNamedDatabaseBackup(
    sourcePath,
    backupSourceDirectory,
    'manual',
    new Date(2026, 7, 23, 17, 14)
  );
  const blockedBackupDirectory = path.join(directory, 'blocked-backups');
  fs.writeFileSync(blockedBackupDirectory, 'this is a file, not a directory');

  await assert.rejects(
    restoreDatabaseBackup(backup.path, sourcePath, blockedBackupDirectory),
    /备份|directory|ENOTDIR|EEXIST/i
  );
  const current = new Database(sourcePath, { readonly: true });
  assert.equal(
    current.prepare('SELECT customer_name FROM orders WHERE id = 1').get().customer_name,
    '翰禾'
  );
  current.close();
});

test('restore failure before replacement leaves the original database unchanged', async () => {
  const { directory, sourcePath } = makeOrderDeskDatabase();
  const backupDirectory = path.join(directory, 'Backups');
  const backup = await createNamedDatabaseBackup(
    sourcePath,
    backupDirectory,
    'manual',
    new Date(2026, 7, 23, 17, 14)
  );
  const beforeRestorePath = path.join(directory, 'before-restore-backups');
  let closeCalled = false;

  await assert.rejects(
    restoreDatabaseBackup(backup.path, sourcePath, beforeRestorePath, {
      beforeReplace: () => {
        closeCalled = true;
        throw new Error('simulated close failure');
      },
    }),
    /simulated close failure/
  );
  assert.equal(closeCalled, true);
  const current = new Database(sourcePath, { readonly: true });
  assert.equal(
    current.prepare('SELECT customer_name FROM orders WHERE id = 1').get().customer_name,
    '翰禾'
  );
  current.close();
  assert.equal(
    fs.readdirSync(beforeRestorePath).some((name) => name.includes('before-restore')),
    true
  );
});
