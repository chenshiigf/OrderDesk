import { app, dialog, ipcMain, shell } from 'electron';
import { WorkspaceIpcChannel, formatIpcError } from '@shared/ipc';
import type { WorkspaceBootstrap } from './workspace-bootstrap';
import {
  assertValidOrderDeskBackup,
  createNamedDatabaseBackup,
  deleteDatabaseBackup,
  getBackupDirectory,
  getLatestManualDatabaseBackup,
  listRecentDatabaseBackups,
  restoreDatabaseBackup,
} from './database-backup-service';
import { closeActiveDb, openWorkspaceDatabase } from './company-manager';
import { scheduleRestoreRestart } from './workspace-restart';
import type { WorkspaceStartupState } from '@shared/workspace';

interface WorkspaceRuntime {
  bootstrap: WorkspaceBootstrap;
  documentsDirectory: string;
  backupDirectory: string;
}

let runtime: WorkspaceRuntime | null = null;
let restoreInProgress = false;

type RestoreBackupSelection =
  | { cancelled: true }
  | { cancelled: false; path: string };

interface RestoreBackupResult {
  restored: true;
  path: string;
  beforeRestoreBackupPath: string;
  restartMode: 'development' | 'packaged';
  message: string;
}

export function configureWorkspaceRuntime(nextRuntime: WorkspaceRuntime) {
  runtime = nextRuntime;
}

function requireRuntime() {
  if (!runtime) {
    throw new Error('工作区尚未初始化，请稍后重试。');
  }
  return runtime;
}

async function chooseAndOpenDatabase(): Promise<
  | { cancelled: true; state: WorkspaceStartupState }
  | { cancelled: false; state: WorkspaceStartupState }
> {
  const currentRuntime = requireRuntime();
  const result = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: '订单数据文件', extensions: ['quanto.db'] }],
  });
  if (result.canceled || result.filePaths.length === 0) {
    return { cancelled: true, state: currentRuntime.bootstrap.getState() };
  }
  return {
    cancelled: false,
    state: await currentRuntime.bootstrap.selectDatabase(result.filePaths[0]),
  };
}

async function chooseRestoreBackup(): Promise<RestoreBackupSelection> {
  const currentRuntime = requireRuntime();
  const result = await dialog.showOpenDialog({
    defaultPath: currentRuntime.backupDirectory,
    properties: ['openFile'],
    filters: [
      {
        name: '订单工作台备份',
        extensions: ['odbak', 'db'],
      },
    ],
  });
  if (result.canceled || result.filePaths.length === 0) {
    return { cancelled: true };
  }

  const backupPath = result.filePaths[0];
  assertValidOrderDeskBackup(backupPath);
  return { cancelled: false, path: backupPath };
}

export function registerWorkspaceHandlers() {
  ipcMain.handle(WorkspaceIpcChannel.GetStartupState, async () => {
    try {
      return requireRuntime().bootstrap.getState();
    } catch (error) {
      throw new Error(formatIpcError(error));
    }
  });

  ipcMain.handle(
    WorkspaceIpcChannel.SelectDatabase,
    async (_event, filePath: string) => {
      try {
        return await requireRuntime().bootstrap.selectDatabase(filePath);
      } catch (error) {
        throw new Error(formatIpcError(error));
      }
    }
  );

  ipcMain.handle(WorkspaceIpcChannel.ChooseDatabase, async () => {
    try {
      return await chooseAndOpenDatabase();
    } catch (error) {
      throw new Error(formatIpcError(error));
    }
  });

  ipcMain.handle(WorkspaceIpcChannel.GetInfo, async () => {
    try {
      const currentRuntime = requireRuntime();
      const state = currentRuntime.bootstrap.getState();
      return {
        state,
        documentsDirectory: currentRuntime.documentsDirectory,
        backupDirectory: currentRuntime.backupDirectory,
      };
    } catch (error) {
      throw new Error(formatIpcError(error));
    }
  });

  ipcMain.handle(WorkspaceIpcChannel.ManualBackup, async () => {
    try {
      const currentRuntime = requireRuntime();
      const state = currentRuntime.bootstrap.getState();
      if (state.status !== 'ready' || !state.path) {
        throw new Error('当前没有已打开的数据文件。');
      }
      return await createNamedDatabaseBackup(
        state.path,
        currentRuntime.backupDirectory,
        'manual'
      );
    } catch (error) {
      throw new Error(formatIpcError(error));
    }
  });

  ipcMain.handle(WorkspaceIpcChannel.ListRecentBackups, async () => {
    try {
      const backupDirectory = requireRuntime().backupDirectory;
      return {
        backups: listRecentDatabaseBackups(backupDirectory),
        latestManualBackup: getLatestManualDatabaseBackup(backupDirectory),
      };
    } catch (error) {
      throw new Error(formatIpcError(error));
    }
  });

  ipcMain.handle(
    WorkspaceIpcChannel.DeleteBackup,
    async (_event, backupPath: string) => {
      try {
        if (typeof backupPath !== 'string' || backupPath.trim().length === 0) {
          throw new Error('备份文件路径无效。');
        }
        const currentRuntime = requireRuntime();
        const state = currentRuntime.bootstrap.getState();
        if (state.status !== 'ready' || !state.path) {
          throw new Error('当前没有已打开的数据文件。');
        }
        return deleteDatabaseBackup(
          backupPath,
          currentRuntime.backupDirectory,
          state.path
        );
      } catch (error) {
        throw new Error(formatIpcError(error));
      }
    }
  );

  ipcMain.handle(WorkspaceIpcChannel.OpenBackupFolder, async () => {
    try {
      const currentRuntime = requireRuntime();
      const backupDirectory = getBackupDirectory(currentRuntime.documentsDirectory);
      const errorMessage = await shell.openPath(backupDirectory);
      if (errorMessage) {
        throw new Error(errorMessage);
      }
      return { opened: true, path: backupDirectory };
    } catch (error) {
      throw new Error(formatIpcError(error));
    }
  });

  ipcMain.handle(WorkspaceIpcChannel.ChooseRestoreBackup, async () => {
    try {
      return await chooseRestoreBackup();
    } catch (error) {
      throw new Error(formatIpcError(error));
    }
  });

  ipcMain.handle(
    WorkspaceIpcChannel.RestoreBackup,
    async (_event, backupPath: string): Promise<RestoreBackupResult> => {
      if (restoreInProgress) {
        throw new Error('恢复操作正在进行，请稍候。');
      }
      restoreInProgress = true;
      let currentDatabasePath: string | null = null;
      let databaseClosed = false;
      try {
        const currentRuntime = requireRuntime();
        const state = currentRuntime.bootstrap.getState();
        if (state.status !== 'ready' || !state.path) {
          throw new Error('当前没有已打开的数据文件。');
        }
        currentDatabasePath = state.path;

        // The file is checked again here to protect the confirmation step
        // against a changed, moved, or damaged file after selection.
        assertValidOrderDeskBackup(backupPath);
        const result = await restoreDatabaseBackup(
          backupPath,
          state.path,
          currentRuntime.backupDirectory,
          {
            beforeReplace: () => {
              closeActiveDb();
              databaseClosed = true;
            },
          }
        );

        const restart = scheduleRestoreRestart(
          app.isPackaged ? 'packaged' : 'development',
          {
            relaunch: () => app.relaunch(),
            exit: (code) => app.exit(code),
            quit: () => app.quit(),
          }
        );
        return {
          restored: true,
          path: result.path,
          beforeRestoreBackupPath: result.beforeRestoreBackupPath,
          restartMode: restart.mode,
          message: restart.message,
        };
      } catch (error) {
        if (databaseClosed && currentDatabasePath) {
          try {
            openWorkspaceDatabase(currentDatabasePath, { create: false });
          } catch {
            throw new Error(
              '恢复失败，原数据库已保留，但重新打开失败，请重启工作台。'
            );
          }
        }
        throw new Error(formatIpcError(error));
      } finally {
        restoreInProgress = false;
      }
    }
  );
}
