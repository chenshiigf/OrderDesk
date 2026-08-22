import fs from 'node:fs';
import path from 'node:path';
import {
  createEmptyWorkspaceState,
  type WorkspaceState,
} from '../shared/workspace.ts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function sanitizeState(value: unknown): WorkspaceState {
  const defaults = createEmptyWorkspaceState();
  if (!isRecord(value)) {
    return defaults;
  }

  const takeoverBackups: WorkspaceState['takeoverBackups'] = {};
  if (isRecord(value.takeoverBackups)) {
    for (const [key, record] of Object.entries(value.takeoverBackups)) {
      if (
        isRecord(record) &&
        typeof record.path === 'string' &&
        typeof record.completedAt === 'string'
      ) {
        takeoverBackups[key] = {
          path: record.path,
          completedAt: record.completedAt,
        };
      }
    }
  }

  const automaticBackups: WorkspaceState['automaticBackups'] = {};
  if (isRecord(value.automaticBackups)) {
    for (const [key, record] of Object.entries(value.automaticBackups)) {
      if (
        isRecord(record) &&
        typeof record.date === 'string' &&
        typeof record.path === 'string'
      ) {
        automaticBackups[key] = { date: record.date, path: record.path };
      }
    }
  }

  return {
    version: 1,
    lastOpenedDatabasePath: isStringOrNull(value.lastOpenedDatabasePath)
      ? value.lastOpenedDatabasePath
      : null,
    lastOpenedAt: isStringOrNull(value.lastOpenedAt)
      ? value.lastOpenedAt
      : null,
    takeoverBackups,
    automaticBackups,
  };
}

export function loadWorkspaceState(filePath: string): WorkspaceState {
  try {
    if (!fs.existsSync(filePath)) {
      return createEmptyWorkspaceState();
    }
    return sanitizeState(JSON.parse(fs.readFileSync(filePath, 'utf8')));
  } catch {
    // A damaged state file must never prevent the app from discovering a
    // database. The old state is treated as empty and replaced on next save.
    return createEmptyWorkspaceState();
  }
}

/**
 * Persist workspace metadata without ever partially overwriting the live
 * JSON file. The temporary file is kept beside the destination so rename is
 * atomic on the same volume.
 */
export function saveWorkspaceState(filePath: string, state: WorkspaceState) {
  const directory = path.dirname(filePath);
  fs.mkdirSync(directory, { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const payload = `${JSON.stringify(sanitizeState(state), null, 2)}\n`;

  let fileDescriptor: number | undefined;
  try {
    fileDescriptor = fs.openSync(temporaryPath, 'w');
    fs.writeFileSync(fileDescriptor, payload, 'utf8');
    fs.fsyncSync(fileDescriptor);
    fs.closeSync(fileDescriptor);
    fileDescriptor = undefined;
    fs.renameSync(temporaryPath, filePath);
  } finally {
    if (fileDescriptor !== undefined) {
      fs.closeSync(fileDescriptor);
    }
    if (fs.existsSync(temporaryPath)) {
      fs.rmSync(temporaryPath, { force: true });
    }
  }
}

