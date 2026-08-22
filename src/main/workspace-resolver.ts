import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type {
  WorkspaceCandidate,
  WorkspaceResolution,
} from '../shared/workspace.ts';

export interface WorkspaceFileSystem {
  existsSync(filePath: string): boolean;
  statSync(filePath: string): fs.Stats;
  readdirSync(
    directory: string,
    options: { withFileTypes: true }
  ): fs.Dirent[];
}

export interface WorkspaceDatabaseValidator {
  validate(filePath: string): WorkspaceCandidate | null;
}

export function normalizeDatabasePath(
  filePath: string,
  platform: NodeJS.Platform = process.platform
) {
  const looksLikeWindowsPath =
    platform === 'win32' || /^[A-Za-z]:[\\/]/.test(filePath);
  if (looksLikeWindowsPath) {
    return path.win32.normalize(filePath).toLowerCase();
  }
  return path.resolve(filePath);
}

export function databaseId(filePath: string) {
  return crypto
    .createHash('sha256')
    .update(normalizeDatabasePath(filePath))
    .digest('hex')
    .slice(0, 12);
}

function displayName(filePath: string) {
  return path.basename(filePath).replace(/\.quanto\.db$/i, '') || '订单工作区';
}

export const defaultDatabaseValidator: WorkspaceDatabaseValidator = {
  validate(filePath) {
    let sqlite: Database.Database | undefined;
    try {
      if (!fs.statSync(filePath).isFile()) {
        return null;
      }
      sqlite = new Database(filePath, { readonly: true, fileMustExist: true });
      const integrity = sqlite
        .pragma('integrity_check', { simple: true })
        .toString();
      if (integrity.toLowerCase() !== 'ok') {
        return null;
      }
      const tables = sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('companies', 'orders')"
        )
        .all() as Array<{ name: string }>;
      if (
        !tables.some(
          (table) => table.name === 'companies' || table.name === 'orders'
        )
      ) {
        return null;
      }
      const stats = fs.statSync(filePath);
      return {
        path: filePath,
        name: displayName(filePath),
        lastModified: stats.mtime.toISOString(),
        databaseId: databaseId(filePath),
      };
    } catch {
      return null;
    } finally {
      sqlite?.close();
    }
  },
};

export function discoverDatabaseCandidates(
  directories: string[],
  validator: WorkspaceDatabaseValidator = defaultDatabaseValidator,
  fileSystem: WorkspaceFileSystem = fs
) {
  const seen = new Set<string>();
  const candidates: WorkspaceCandidate[] = [];

  for (const directory of directories) {
    let entries: fs.Dirent[];
    try {
      entries = fileSystem.readdirSync(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.quanto.db')) {
        continue;
      }
      const filePath = path.join(directory, entry.name);
      const key = normalizeDatabasePath(filePath);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const candidate = validator.validate(filePath);
      if (candidate) {
        candidates.push(candidate);
      }
    }
  }

  return candidates;
}

export function resolveWorkspace(
  lastOpenedDatabasePath: string | null,
  candidates: WorkspaceCandidate[],
  validateLastOpened: (filePath: string) => boolean,
  newDatabasePath: string
): WorkspaceResolution {
  if (lastOpenedDatabasePath && validateLastOpened(lastOpenedDatabasePath)) {
    return {
      kind: 'ready',
      path: lastOpenedDatabasePath,
      databaseId: databaseId(lastOpenedDatabasePath),
      source: 'last-opened',
    };
  }

  if (candidates.length === 0) {
    return {
      kind: 'ready',
      path: newDatabasePath,
      databaseId: databaseId(newDatabasePath),
      source: 'new',
    };
  }

  if (candidates.length === 1) {
    return {
      kind: 'ready',
      path: candidates[0].path,
      databaseId: candidates[0].databaseId,
      source: 'single-discovered',
    };
  }

  return { kind: 'choose', candidates };
}

