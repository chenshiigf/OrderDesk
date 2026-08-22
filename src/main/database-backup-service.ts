import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { databaseId } from './workspace-resolver.ts';

export type BackupKind = 'takeover' | 'auto' | 'manual';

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
  if (kind === 'auto') {
    return `orderdesk-${id}-auto-${parts.date}.db`;
  }
  if (kind === 'manual') {
    return `orderdesk-${id}-manual-${parts.timestamp}.db`;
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
