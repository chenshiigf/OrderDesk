import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { databaseId } from './workspace-resolver.ts';

export type BackupKind =
  | 'takeover'
  | 'auto'
  | 'manual'
  | 'before-restore';

export type UserVisibleBackupKind = 'manual' | 'before-restore';

export interface RecentDatabaseBackup {
  path: string;
  filename: string;
  createdAt: number;
  sizeBytes: number;
  kind: UserVisibleBackupKind;
}

export interface DatabaseBackupResult {
  path: string;
  databaseId: string;
  kind: BackupKind;
}

function pad(value: number) {
  return String(value).padStart(2, '0');
}

function dateParts(now: Date) {
  return {
    date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    minuteTimestamp: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(
      now.getDate()
    )}-${pad(now.getHours())}${pad(now.getMinutes())}`,
    timestamp: `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(
      now.getDate()
    )}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`,
  };
}

export function buildBackupFilename(
  sourcePath: string,
  kind: BackupKind,
  now = new Date()
) {
  const id = databaseId(sourcePath);
  const parts = dateParts(now);
  if (kind === 'manual') {
    return `订单工作台-${parts.minuteTimestamp}.odbak`;
  }
  if (kind === 'auto') {
    return `orderdesk-${id}-auto-${parts.date}.db`;
  }
  if (kind === 'before-restore') {
    return `orderdesk-${id}-before-restore-${parts.timestamp}.db`;
  }
  return `orderdesk-${id}-takeover-${parts.timestamp}.db`;
}

export function getBackupDirectory(documentsDirectory: string) {
  return path.join(documentsDirectory, '订单工作台', 'Backups');
}

function nextAvailablePath(filePath: string) {
  if (!fs.existsSync(filePath)) {
    return filePath;
  }
  const extension = path.extname(filePath);
  const stem = filePath.slice(0, -extension.length);
  let index = 2;
  let candidate = `${stem}-${index}${extension}`;
  while (fs.existsSync(candidate)) {
    index += 1;
    candidate = `${stem}-${index}${extension}`;
  }
  return candidate;
}

export function isValidSqliteBackup(filePath: string) {
  let sqlite: Database.Database | undefined;
  try {
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      return false;
    }
    sqlite = new Database(filePath, { readonly: true, fileMustExist: true });
    const integrity = sqlite
      .pragma('integrity_check', { simple: true })
      .toString();
    return integrity.toLowerCase() === 'ok';
  } catch {
    return false;
  } finally {
    sqlite?.close();
  }
}

const REQUIRED_ORDERDESK_TABLES = [
  'orders',
  'order_transactions',
  'order_status_history',
] as const;

function inspectOrderDeskBackup(filePath: string) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return { valid: false, message: '备份文件不存在。' } as const;
  }

  let sqlite: Database.Database | undefined;
  try {
    sqlite = new Database(filePath, { readonly: true, fileMustExist: true });
    const integrity = sqlite
      .pragma('integrity_check', { simple: true })
      .toString();
    if (integrity.toLowerCase() !== 'ok') {
      return { valid: false, message: '备份文件完整性检查未通过。' } as const;
    }

    const tableNames = new Set(
      (
        sqlite
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('orders', 'order_transactions', 'order_status_history')"
          )
          .all() as Array<{ name: string }>
      ).map((table) => table.name)
    );
    if (!REQUIRED_ORDERDESK_TABLES.every((table) => tableNames.has(table))) {
      return {
        valid: false,
        message: '所选文件不是有效的订单工作台数据库。',
      } as const;
    }

    return { valid: true } as const;
  } catch {
    return { valid: false, message: '备份文件不是有效的 SQLite 数据库。' } as const;
  } finally {
    sqlite?.close();
  }
}

export function isValidOrderDeskBackup(filePath: string) {
  return inspectOrderDeskBackup(filePath).valid;
}

export function assertValidOrderDeskBackup(filePath: string) {
  const result = inspectOrderDeskBackup(filePath);
  if (!result.valid) {
    throw new Error(result.message);
  }
}

function assertValidBackup(filePath: string) {
  if (!isValidSqliteBackup(filePath)) {
    throw new Error('Backup integrity check failed.');
  }
}

/**
 * Copy a SQLite database using SQLite's online backup API, never a raw file
 * copy. The temporary file is validated and atomically renamed only after the
 * backup can be reopened successfully.
 */
export async function createSafeDatabaseBackup(
  sourcePath: string,
  destinationPath: string,
  kind: BackupKind
): Promise<DatabaseBackupResult> {
  if (!fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isFile()) {
    throw new Error('Source database file was not found.');
  }
  fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
  const finalPath = nextAvailablePath(destinationPath);
  const temporaryPath = `${finalPath}.${process.pid}.${Date.now()}.tmp`;
  let source: Database.Database | undefined;
  try {
    source = new Database(sourcePath, { readonly: true, fileMustExist: true });
    await source.backup(temporaryPath);
    source.close();
    source = undefined;

    assertValidBackup(temporaryPath);
    fs.renameSync(temporaryPath, finalPath);
    assertValidBackup(finalPath);
    return {
      path: finalPath,
      databaseId: databaseId(sourcePath),
      kind,
    };
  } catch (error) {
    throw error instanceof Error
      ? error
      : new Error('Unable to create a safe database backup.');
  } finally {
    source?.close();
    if (fs.existsSync(temporaryPath)) {
      fs.rmSync(temporaryPath, { force: true });
    }
  }
}

export async function createNamedDatabaseBackup(
  sourcePath: string,
  backupDirectory: string,
  kind: BackupKind,
  now = new Date()
) {
  const destinationPath = path.join(
    backupDirectory,
    buildBackupFilename(sourcePath, kind, now)
  );
  return createSafeDatabaseBackup(sourcePath, destinationPath, kind);
}

function identifyUserVisibleBackup(filename: string): UserVisibleBackupKind | null {
  if (
    /^订单工作台-\d{4}-\d{2}-\d{2}-\d{4}(?:-\d+)?\.odbak$/i.test(
      filename
    )
  ) {
    return 'manual';
  }
  if (
    /^orderdesk-[a-f0-9]{12}-before-restore-\d{8}-\d{6}(?:-\d+)?\.db$/i.test(
      filename
    )
  ) {
    return 'before-restore';
  }
  return null;
}

export function listRecentDatabaseBackups(
  backupDirectory: string,
  limit = 5
): RecentDatabaseBackup[] {
  if (!fs.existsSync(backupDirectory)) {
    return [];
  }
  try {
    if (!fs.statSync(backupDirectory).isDirectory()) {
      throw new Error('备份目录不可读取。');
    }
  } catch (error) {
    if (error instanceof Error && error.message === '备份目录不可读取。') {
      throw error;
    }
    throw new Error('无法读取备份目录。');
  }

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(backupDirectory, { withFileTypes: true });
  } catch {
    throw new Error('无法读取备份目录。');
  }

  const candidates: RecentDatabaseBackup[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) {
      continue;
    }
    const kind = identifyUserVisibleBackup(entry.name);
    if (!kind) {
      continue;
    }
    const filePath = path.join(backupDirectory, entry.name);
    try {
      const stats = fs.statSync(filePath);
      if (!stats.isFile()) {
        continue;
      }
      candidates.push({
        path: filePath,
        filename: entry.name,
        createdAt: stats.mtimeMs,
        sizeBytes: stats.size,
        kind,
      });
    } catch {
      // A backup may disappear while the directory is being inspected.
    }
  }

  candidates.sort(
    (left, right) =>
      right.createdAt - left.createdAt ||
      right.filename.localeCompare(left.filename)
  );
  const maxItems = Math.max(0, Math.floor(limit));
  if (maxItems === 0 || candidates.length === 0) {
    return [];
  }
  return candidates.slice(0, maxItems);
}

export function getLatestManualDatabaseBackup(
  backupDirectory: string
): RecentDatabaseBackup | null {
  return (
    listRecentDatabaseBackups(backupDirectory, Number.MAX_SAFE_INTEGER).find(
      (backup) => backup.kind === 'manual'
    ) ?? null
  );
}

function isPathInsideDirectory(filePath: string, directoryPath: string) {
  const relativePath = path.relative(directoryPath, filePath);
  return (
    relativePath.length > 0 &&
    relativePath !== '..' &&
    !relativePath.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relativePath)
  );
}

export interface DeleteDatabaseBackupResult {
  path: string;
  filename: string;
  kind: UserVisibleBackupKind;
}

export function deleteDatabaseBackup(
  backupPath: string,
  backupDirectory: string,
  activeDatabasePath: string
): DeleteDatabaseBackupResult {
  let backupDirectoryRealPath: string;
  let requestedRealPath: string;
  try {
    backupDirectoryRealPath = fs.realpathSync(backupDirectory);
    requestedRealPath = fs.realpathSync(backupPath);
  } catch {
    throw new Error('备份文件不存在或备份目录不可读取。');
  }

  if (!fs.statSync(backupDirectoryRealPath).isDirectory()) {
    throw new Error('备份目录不可读取。');
  }

  const resolvedBackupDirectory = path.resolve(backupDirectory);
  const resolvedBackupPath = path.resolve(backupPath);
  if (
    !isPathInsideDirectory(resolvedBackupPath, resolvedBackupDirectory) ||
    !isPathInsideDirectory(requestedRealPath, backupDirectoryRealPath)
  ) {
    throw new Error('只能删除备份目录中的备份文件。');
  }

  const requestedStats = fs.lstatSync(backupPath);
  if (!requestedStats.isFile() || requestedStats.isSymbolicLink()) {
    throw new Error('只能删除备份目录中的普通备份文件。');
  }

  const filename = path.basename(backupPath);
  const kind = identifyUserVisibleBackup(filename);
  if (!kind) {
    throw new Error('只能删除手动备份或恢复前保护文件。');
  }

  let activeDatabaseRealPath: string | null = null;
  try {
    activeDatabaseRealPath = fs.realpathSync(activeDatabasePath);
  } catch {
    // The active database check below still compares normalized paths when
    // the current database has disappeared during shutdown or recovery.
  }
  if (
    resolvedBackupPath === path.resolve(activeDatabasePath) ||
    (activeDatabaseRealPath && requestedRealPath === activeDatabaseRealPath)
  ) {
    throw new Error('不能删除当前正在使用的数据文件。');
  }

  fs.unlinkSync(backupPath);
  return { path: backupPath, filename, kind };
}

export interface DatabaseRestoreResult {
  path: string;
  beforeRestoreBackupPath: string;
}

interface RestoreDatabaseOptions {
  now?: Date;
  beforeReplace?: () => void | Promise<void>;
}

function restoreTemporaryPath(targetPath: string, suffix: string) {
  return nextAvailablePath(
    `${targetPath}.${process.pid}.${Date.now()}.${suffix}.tmp`
  );
}

function rollbackDatabaseReplacement(
  targetPath: string,
  displacedPath: string
) {
  try {
    if (fs.existsSync(targetPath)) {
      fs.rmSync(targetPath, { force: true });
    }
    fs.renameSync(displacedPath, targetPath);
  } catch {
    throw new Error(
      '恢复数据库失败，原数据库回滚失败。请保留备份文件并联系管理员。'
    );
  }
}

function replaceDatabaseFile(targetPath: string, stagedPath: string) {
  const displacedPath = restoreTemporaryPath(targetPath, 'original');
  let originalDisplaced = false;
  try {
    // Keep the original database as a same-volume rollback point. This avoids
    // deleting the live database before the staged replacement is ready.
    fs.renameSync(targetPath, displacedPath);
    originalDisplaced = true;
    fs.renameSync(stagedPath, targetPath);
    assertValidOrderDeskBackup(targetPath);
  } catch (error) {
    if (originalDisplaced) {
      rollbackDatabaseReplacement(targetPath, displacedPath);
    }
    throw error instanceof Error
      ? error
      : new Error('无法安全替换当前数据库。');
  }

  // The before-restore backup is the durable user-visible rollback point.
  // The displaced file is only an implementation detail and can be removed
  // after the replacement has been checked.
  try {
    fs.rmSync(displacedPath, { force: true });
  } catch {
    // A cleanup failure must not turn a successful restore into a false
    // failure. Keeping this extra copy is safer than deleting it forcefully.
  }
}

/**
 * Restore a validated OrderDesk database into a closed target path. The
 * caller supplies beforeReplace so the active database connection can be
 * closed only after all backup and staging checks have completed.
 */
export async function restoreDatabaseBackup(
  backupPath: string,
  targetPath: string,
  backupDirectory: string,
  options: RestoreDatabaseOptions = {}
): Promise<DatabaseRestoreResult> {
  if (!fs.existsSync(targetPath) || !fs.statSync(targetPath).isFile()) {
    throw new Error('当前数据文件不存在，无法恢复。');
  }
  if (path.resolve(backupPath) === path.resolve(targetPath)) {
    throw new Error('不能使用当前数据文件自身进行恢复。');
  }

  // Re-check immediately before any mutation so a selected file cannot be
  // swapped or damaged between the chooser and the confirmation action.
  assertValidOrderDeskBackup(backupPath);

  const beforeRestoreBackup = await createNamedDatabaseBackup(
    targetPath,
    backupDirectory,
    'before-restore',
    options.now
  );
  const stagedPath = restoreTemporaryPath(targetPath, 'restore');

  try {
    fs.copyFileSync(backupPath, stagedPath);
    assertValidOrderDeskBackup(stagedPath);
    await options.beforeReplace?.();
    replaceDatabaseFile(targetPath, stagedPath);
    return {
      path: targetPath,
      beforeRestoreBackupPath: beforeRestoreBackup.path,
    };
  } finally {
    if (fs.existsSync(stagedPath)) {
      fs.rmSync(stagedPath, { force: true });
    }
  }
}

export function rotateAutomaticBackups(
  backupDirectory: string,
  sourcePath: string,
  keep = 30
) {
  if (!fs.existsSync(backupDirectory)) {
    return;
  }
  const id = databaseId(sourcePath);
  const files = fs
    .readdirSync(backupDirectory, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.startsWith(`orderdesk-${id}-auto-`) &&
        entry.name.endsWith('.db')
    )
    .map((entry) => {
      const filePath = path.join(backupDirectory, entry.name);
      return { filePath, mtime: fs.statSync(filePath).mtimeMs };
    })
    .sort((left, right) => right.mtime - left.mtime);

  for (const file of files.slice(keep)) {
    fs.rmSync(file.filePath, { force: true });
  }
}
