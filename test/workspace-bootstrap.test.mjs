import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';

import { createWorkspaceBootstrap } from '../src/main/workspace-bootstrap.ts';
import { databaseId } from '../src/main/workspace-resolver.ts';
import { companiesTable } from '../src/db/schema/companies.ts';

function makeDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'orderdesk-bootstrap-'));
}

function makeCandidate(filePath) {
  return {
    path: filePath,
    name: path.basename(filePath),
    lastModified: new Date().toISOString(),
    databaseId: databaseId(filePath),
  };
}

function makeValidator(validPaths) {
  return {
    validate(filePath) {
      return validPaths.has(filePath) ? makeCandidate(filePath) : null;
    },
  };
}

function createSqlite(filePath) {
  const sqlite = new Database(filePath);
  sqlite.exec('CREATE TABLE companies (id INTEGER PRIMARY KEY, name TEXT NOT NULL)');
  sqlite.close();
}

test('existing database takeover backup is completed before migration/open', async () => {
  const directory = makeDirectory();
  const sourcePath = path.join(directory, 'legacy.quanto.db');
  const backupPath = path.join(directory, 'legacy-backup.db');
  createSqlite(sourcePath);
  const calls = [];
  const bootstrap = createWorkspaceBootstrap({
    documentsDirectory: directory,
    statePath: path.join(directory, 'workspace.json'),
    databaseDirectories: [directory],
    newDatabasePath: path.join(directory, 'new.quanto.db'),
    backupDirectory: directory,
    validator: makeValidator(new Set([sourcePath])),
    createBackup: async () => {
      calls.push('backup');
      fs.copyFileSync(sourcePath, backupPath);
      return { path: backupPath, databaseId: databaseId(sourcePath), kind: 'takeover' };
    },
    openDatabase: () => {
      calls.push('open');
    },
    now: () => new Date('2026-08-22T10:00:00.000Z'),
  });

  const result = await bootstrap.initialize();
  assert.equal(result.status, 'ready');
  assert.deepEqual(calls.slice(0, 2), ['backup', 'open']);
  const saved = JSON.parse(fs.readFileSync(path.join(directory, 'workspace.json'), 'utf8'));
  assert.equal(saved.lastOpenedDatabasePath, sourcePath);
  assert.equal(saved.takeoverBackups[ sourcePath.toLowerCase() ]?.path, backupPath);
});

test('new install opens the default database through the injected formal migration hook', async () => {
  const directory = makeDirectory();
  const newPath = path.join(directory, '订单工作台', 'OrderDesk.quanto.db');
  const calls = [];
  const bootstrap = createWorkspaceBootstrap({
    documentsDirectory: directory,
    statePath: path.join(directory, 'workspace.json'),
    databaseDirectories: [directory],
    newDatabasePath: newPath,
    validator: makeValidator(new Set()),
    openDatabase: (filePath, options) => calls.push({ filePath, options }),
    createBackup: async () => {
      throw new Error('new databases do not need takeover backup');
    },
    logger: { error() {}, warn() {} },
  });

  const result = await bootstrap.initialize();
  assert.equal(result.status, 'ready');
  assert.equal(fs.existsSync(path.dirname(newPath)), true);
  assert.deepEqual(calls, [{ filePath: newPath, options: { create: true } }]);
});

test('new install uses formal migrations and creates a hidden compatibility Company row', async () => {
  const directory = makeDirectory();
  const newPath = path.join(directory, 'OrderDesk.quanto.db');
  let sqlite;
  const bootstrap = createWorkspaceBootstrap({
    documentsDirectory: directory,
    statePath: path.join(directory, 'workspace.json'),
    databaseDirectories: [directory],
    newDatabasePath: newPath,
    validator: makeValidator(new Set()),
    openDatabase: (filePath, options) => {
      sqlite = new Database(filePath, { fileMustExist: !options.create });
      sqlite.pragma('foreign_keys = ON');
      const db = drizzle(sqlite);
      migrate(db, { migrationsFolder: path.join(process.cwd(), 'drizzle') });
      db.insert(companiesTable)
        .values({
          name: '订单工作台',
          city: '未设置',
          pinCode: '000000',
          state: '未设置',
          stateCode: '00',
        })
        .run();
    },
    createBackup: async (sourcePath, backupDirectory, kind) => ({
      path: sourcePath,
      databaseId: databaseId(sourcePath),
      kind,
    }),
  });

  const result = await bootstrap.initialize();
  assert.equal(result.status, 'ready');
  const tables = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('orders', 'order_transactions', 'order_status_history') ORDER BY name")
    .all()
    .map((row) => row.name);
  assert.deepEqual(tables, ['order_status_history', 'order_transactions', 'orders']);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM companies').get().count, 1);
  sqlite.close();
});

test('multiple valid databases return chooser state and selected path is persisted', async () => {
  const directory = makeDirectory();
  const firstPath = path.join(directory, 'first.quanto.db');
  const secondPath = path.join(directory, 'second.quanto.db');
  createSqlite(firstPath);
  createSqlite(secondPath);
  const validPaths = new Set([firstPath, secondPath]);
  const statePath = path.join(directory, 'workspace.json');
  const bootstrap = createWorkspaceBootstrap({
    documentsDirectory: directory,
    statePath,
    databaseDirectories: [directory],
    newDatabasePath: path.join(directory, 'new.quanto.db'),
    validator: makeValidator(validPaths),
    createBackup: async (sourcePath) => ({
      path: sourcePath,
      databaseId: databaseId(sourcePath),
      kind: 'takeover',
    }),
    openDatabase: () => undefined,
  });

  const chooser = await bootstrap.initialize();
  assert.equal(chooser.status, 'choose');
  const selected = await bootstrap.selectDatabase(secondPath);
  assert.equal(selected.status, 'ready');
  const saved = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  assert.equal(saved.lastOpenedDatabasePath, secondPath);
});

test('legacy recent-companies path is used as a validated last-opened fallback', async () => {
  const directory = makeDirectory();
  const firstPath = path.join(directory, 'legacy-first.quanto.db');
  const secondPath = path.join(directory, 'legacy-second.quanto.db');
  createSqlite(firstPath);
  createSqlite(secondPath);
  fs.writeFileSync(
    path.join(directory, 'recent-companies.json'),
    JSON.stringify([
      { name: '旧业务数据', filePath: firstPath, lastOpened: '2026-08-22T00:00:00.000Z' },
      { name: '另一个数据文件', filePath: secondPath, lastOpened: '2026-08-23T00:00:00.000Z' },
    ])
  );
  const opened = [];
  const validPaths = new Set([firstPath, secondPath]);
  const bootstrap = createWorkspaceBootstrap({
    documentsDirectory: directory,
    statePath: path.join(directory, 'workspace.json'),
    databaseDirectories: [directory],
    newDatabasePath: path.join(directory, 'new.quanto.db'),
    validator: makeValidator(validPaths),
    createBackup: async (sourcePath, _backupDirectory, kind) => ({
      path: sourcePath,
      databaseId: databaseId(sourcePath),
      kind,
    }),
    openDatabase: (filePath) => opened.push(filePath),
  });

  const result = await bootstrap.initialize();
  assert.equal(result.status, 'ready');
  assert.deepEqual(opened, [firstPath]);
});
