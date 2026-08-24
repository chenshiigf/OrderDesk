import fs from 'node:fs';
import path from 'node:path';
import {
  createNamedDatabaseBackup,
  getBackupDirectory,
  isValidSqliteBackup,
  rotateAutomaticBackups,
} from './database-backup-service.ts';
import type { BackupKind } from './database-backup-service.ts';
import {
  loadWorkspaceState,
  saveWorkspaceState,
} from './workspace-state.ts';
import {
  defaultDatabaseValidator,
  discoverDatabaseCandidates,
  normalizeDatabasePath,
  resolveWorkspace,
  type WorkspaceDatabaseValidator,
} from './workspace-resolver.ts';
import {
  type WorkspaceStartupState,
  type WorkspaceState,
} from '../shared/workspace.ts';

export interface WorkspaceBootstrapOptions {
  documentsDirectory: string;
  statePath?: string;
  databaseDirectories?: string[];
  newDatabasePath?: string;
  backupDirectory?: string;
  validator?: WorkspaceDatabaseValidator;
  now?: () => Date;
  openDatabase?: (
    filePath: string,
    options: { create?: boolean }
  ) => unknown;
  createBackup?: (
    sourcePath: string,
    backupDirectory: string,
    kind: BackupKind,
    now?: Date
  ) => Promise<{ path: string; databaseId: string; kind: BackupKind }>;
  logger?: Pick<Console, 'error' | 'warn'>;
}

export interface WorkspaceBootstrap {
  initialize(): Promise<WorkspaceStartupState>;
  selectDatabase(filePath: string): Promise<WorkspaceStartupState>;
  getState(): WorkspaceStartupState;
}

export function getDefaultWorkspacePaths(documentsDirectory: string) {
  const orderDeskDirectory = path.join(documentsDirectory, '订单工作台');
  return {
    orderDeskDirectory,
    statePath: path.join(orderDeskDirectory, 'workspace-state.json'),
    newDatabasePath: path.join(orderDeskDirectory, 'OrderDesk.quanto.db'),
    backupDirectory: getBackupDirectory(documentsDirectory),
    databaseDirectories: [
      path.join(documentsDirectory, 'Quanto Data'),
      orderDeskDirectory,
    ],
  };
}

function currentDate(now: () => Date) {
  const value = now();
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(value.getDate()).padStart(2, '0')}`;
}

function cloneState(state: WorkspaceState) {
  return {
    ...state,
    takeoverBackups: { ...state.takeoverBackups },
    automaticBackups: { ...state.automaticBackups },
  };
}

export function createWorkspaceBootstrap(
  options: WorkspaceBootstrapOptions
): WorkspaceBootstrap {
  const defaults = getDefaultWorkspacePaths(options.documentsDirectory);
  const statePath = options.statePath ?? defaults.statePath;
  const newDatabasePath = options.newDatabasePath ?? defaults.newDatabasePath;
  const backupDirectory = options.backupDirectory ?? defaults.backupDirectory;
  const databaseDirectories =
    options.databaseDirectories ?? defaults.databaseDirectories;
  const validator = options.validator ?? defaultDatabaseValidator;
  const now = options.now ?? (() => new Date());
  const openDatabase =
    options.openDatabase ??
    (() => {
      throw new Error('Workspace database opener is not configured.');
    });
  const createBackup = options.createBackup ?? createNamedDatabaseBackup;
  const logger = options.logger ?? console;
  let state = loadWorkspaceState(statePath);
  let startupState: WorkspaceStartupState = { status: 'loading' };

  function persist() {
    saveWorkspaceState(statePath, state);
  }

  function validatePath(filePath: string) {
    return path.isAbsolute(filePath) && validator.validate(filePath) !== null;
  }

  function candidates() {
    return discoverDatabaseCandidates(databaseDirectories, validator);
  }

  function loadLegacyLastOpenedPath() {
    for (const directory of databaseDirectories) {
      const recentPath = path.join(directory, 'recent-companies.json');
      try {
        if (!fs.existsSync(recentPath)) {
          continue;
        }
        const recent = JSON.parse(fs.readFileSync(recentPath, 'utf8')) as unknown;
        if (!Array.isArray(recent)) {
          continue;
        }
        const first = recent.find(
          (entry): entry is { filePath: string } =>
            typeof entry === 'object' &&
            entry !== null &&
            typeof (entry as { filePath?: unknown }).filePath === 'string'
        );
        if (first) {
          return first.filePath;
        }
      } catch {
        // An old recent file is advisory only; discovery still proceeds.
      }
    }
    return null;
  }

  function markOpened(filePath: string) {
    state = cloneState(state);
    state.lastOpenedDatabasePath = filePath;
    state.lastOpenedAt = now().toISOString();
    persist();
  }

  async function ensureTakeoverBackup(filePath: string) {
    const key = normalizeDatabasePath(filePath);
    const recorded = state.takeoverBackups[key];
    if (recorded && isValidSqliteBackup(recorded.path)) {
      return recorded;
    }
    // This is deliberately awaited before openDatabase. openDatabase runs
    // migrations and compatibility writes, so no existing database can be
    // opened for writing before the takeover backup is durable and checked.
    const backup = await createBackup(
      filePath,
      backupDirectory,
      'takeover',
      now()
    );
    state = cloneState(state);
    state.takeoverBackups[key] = {
      path: backup.path,
      completedAt: now().toISOString(),
    };
    persist();
    return state.takeoverBackups[key];
  }

  async function maybeCreateAutomaticBackup(filePath: string) {
    const key = normalizeDatabasePath(filePath);
    const today = currentDate(now);
    const recorded = state.automaticBackups[key];
    if (recorded?.date === today && isValidSqliteBackup(recorded.path)) {
      return;
    }
    try {
      const backup = await createBackup(
        filePath,
        backupDirectory,
        'auto',
        now()
      );
      state = cloneState(state);
      state.automaticBackups[key] = { date: today, path: backup.path };
      rotateAutomaticBackups(backupDirectory, filePath, 30);
      persist();
    } catch (error) {
      logger.warn('OrderDesk automatic backup failed', error);
      // Daily backups are best effort after the database is safely open.
    }
  }

  async function openResolvedPath(
    filePath: string,
    source: 'last-opened' | 'single-discovered' | 'new'
  ): Promise<WorkspaceStartupState> {
    const exists = fs.existsSync(filePath);
    if (source !== 'new' && !exists) {
      throw new Error('选择的数据文件已不存在。');
    }
    if (source === 'new' && exists && !validatePath(filePath)) {
      throw new Error('默认数据文件存在但无法读取，未覆盖原文件。');
    }
    if (exists) {
      await ensureTakeoverBackup(filePath);
    } else if (source === 'new') {
      // A fresh install may not have the OrderDesk directory yet. Creating
      // only this new-database parent never moves or mutates an existing DB.
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
    }
    openDatabase(filePath, { create: !exists });
    markOpened(filePath);
    await maybeCreateAutomaticBackup(filePath);
    startupState = { status: 'ready', path: filePath };
    return startupState;
  }

  async function initialize() {
    try {
      state = loadWorkspaceState(statePath);
      const discovered = candidates();
      const persistedLastOpenedPath =
        state.lastOpenedDatabasePath ?? loadLegacyLastOpenedPath();
      const resolution = resolveWorkspace(
        persistedLastOpenedPath,
        discovered,
        validatePath,
        newDatabasePath
      );
      if (resolution.kind === 'choose') {
        startupState = { status: 'choose', candidates: resolution.candidates };
        return startupState;
      }
      if (resolution.kind === 'error') {
        throw new Error(resolution.message);
      }
      return await openResolvedPath(resolution.path, resolution.source);
    } catch (error) {
      logger.error('OrderDesk workspace initialization failed', error);
      startupState = {
        status: 'error',
        message: error instanceof Error ? error.message : '无法打开数据文件。',
      };
      return startupState;
    }
  }

  async function selectDatabase(filePath: string) {
    try {
      if (!path.isAbsolute(filePath) || !validatePath(filePath)) {
        throw new Error('所选数据文件无效或不兼容。');
      }
      return await openResolvedPath(filePath, 'single-discovered');
    } catch (error) {
      logger.error('OrderDesk workspace selection failed', error);
      startupState = {
        status: 'error',
        message: error instanceof Error ? error.message : '无法打开所选数据文件。',
      };
      return startupState;
    }
  }

  return {
    initialize,
    selectDatabase,
    getState: () => startupState,
  };
}
