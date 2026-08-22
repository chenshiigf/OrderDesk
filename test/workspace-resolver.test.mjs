import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  databaseId,
  defaultDatabaseValidator,
  discoverDatabaseCandidates,
  normalizeDatabasePath,
  resolveWorkspace,
} from '../src/main/workspace-resolver.ts';
import {
  createEmptyWorkspaceState,
} from '../src/shared/workspace.ts';
import {
  loadWorkspaceState,
  saveWorkspaceState,
} from '../src/main/workspace-state.ts';
import Database from 'better-sqlite3';

test('normalizes Windows database paths case-insensitively', () => {
  assert.equal(
    normalizeDatabasePath('C:/Data/./Orders/ORDER.quanto.db', 'win32'),
    'c:\\data\\orders\\order.quanto.db'
  );
  assert.equal(
    databaseId('C:/Data/Orders/ORDER.quanto.db'),
    databaseId('c:\\data\\orders\\order.quanto.db')
  );
});

test('workspace state round-trips through an atomic file replacement', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'orderdesk-state-'));
  const statePath = path.join(directory, 'workspace.json');
  const state = createEmptyWorkspaceState();
  state.lastOpenedDatabasePath = 'C:\\Data\\Orders.quanto.db';
  state.lastOpenedAt = '2026-08-22T00:00:00.000Z';
  state.takeoverBackups['c:\\data\\orders.quanto.db'] = {
    path: 'C:\\Backups\\orderdesk-abc-auto.db',
    completedAt: state.lastOpenedAt,
  };

  saveWorkspaceState(statePath, state);
  assert.deepEqual(loadWorkspaceState(statePath), state);
  assert.equal(
    fs.readdirSync(directory).some((name) => name.endsWith('.tmp')),
    false
  );
});

function candidate(filePath, modified = '2026-08-22T00:00:00.000Z') {
  return {
    path: filePath,
    name: path.basename(filePath),
    lastModified: modified,
    databaseId: databaseId(filePath),
  };
}

test('last-opened path wins over newer candidate modification time', () => {
  const oldPath = 'C:\\old\\a.quanto.db';
  const newerPath = 'C:\\new\\b.quanto.db';
  const result = resolveWorkspace(
    oldPath,
    [candidate(newerPath, '2026-08-23T00:00:00.000Z'), candidate(oldPath)],
    (filePath) => filePath === oldPath,
    'C:\\Documents\\订单工作台\\OrderDesk.quanto.db'
  );
  assert.equal(result.kind, 'ready');
  assert.equal(result.path, oldPath);
  assert.equal(result.source, 'last-opened');
});

test('one discovered compatible database opens automatically', () => {
  const result = resolveWorkspace(
    null,
    [candidate('C:\\data\\only.quanto.db')],
    () => false,
    'C:\\Documents\\订单工作台\\OrderDesk.quanto.db'
  );
  assert.deepEqual(result, {
    kind: 'ready',
    path: 'C:\\data\\only.quanto.db',
    databaseId: databaseId('C:\\data\\only.quanto.db'),
    source: 'single-discovered',
  });
});

test('multiple discovered databases require a choice instead of mtime guessing', () => {
  const candidates = [
    candidate('C:\\data\\older.quanto.db', '2026-08-20T00:00:00.000Z'),
    candidate('C:\\data\\newer.quanto.db', '2026-08-23T00:00:00.000Z'),
  ];
  const result = resolveWorkspace(
    null,
    candidates,
    () => false,
    'C:\\Documents\\订单工作台\\OrderDesk.quanto.db'
  );
  assert.equal(result.kind, 'choose');
  assert.deepEqual(result.candidates, candidates);
});

test('database discovery checks real SQLite compatibility and ignores unrelated files', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'orderdesk-discovery-'));
  const validPath = path.join(directory, 'valid.quanto.db');
  const invalidPath = path.join(directory, 'invalid.quanto.db');
  const sqlite = new Database(validPath);
  sqlite.exec('CREATE TABLE companies (id INTEGER PRIMARY KEY, name TEXT NOT NULL)');
  sqlite.close();
  fs.writeFileSync(invalidPath, 'not sqlite');
  fs.writeFileSync(path.join(directory, 'notes.db'), 'not a candidate');

  const candidates = discoverDatabaseCandidates([directory]);
  assert.deepEqual(candidates.map((item) => item.path), [validPath]);
  assert.ok(defaultDatabaseValidator.validate(validPath));
  assert.equal(defaultDatabaseValidator.validate(invalidPath), null);
});
