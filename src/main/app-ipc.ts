import { app, ipcMain } from 'electron';
import { AppIpcChannel } from '@shared/ipc';

export function registerAppHandlers() {
  ipcMain.handle(AppIpcChannel.GetVersion, () => app.getVersion());
}
