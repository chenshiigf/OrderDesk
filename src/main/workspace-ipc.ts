import { dialog, ipcMain, shell } from 'electron';
import { WorkspaceIpcChannel, formatIpcError } from '@shared/ipc';
import type { WorkspaceBootstrap } from './workspace-bootstrap';
import {
  createNamedDatabaseBackup,
  getBackupDirectory,
} from './database-backup-service';
import type { WorkspaceStartupState } from '@shared/workspace';

interface WorkspaceRuntime {
  bootstrap: WorkspaceBootstrap;
  documentsDirectory: string;
  backupDirectory: string;
}

let runtime: WorkspaceRuntime | null = null;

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
}

