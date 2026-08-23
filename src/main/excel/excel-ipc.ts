import { dialog, ipcMain, shell } from 'electron';
import { ExcelIpcChannel, formatIpcError } from '../../shared/ipc.ts';
import { getActiveDb } from '../company-manager.ts';
import { isOrderExcelPathKeyUsed } from '../orders/order-core.ts';
import {
  checkExcelFile,
  chooseExcelFile,
  openExcelFile,
  relocateExcelFile,
} from './excel-file-service.ts';
import { parseExcelOrderPreview } from './excel-parser.ts';
import { createResyncPreview } from './excel-resync.ts';
import { PRODUCTION_ORDER_EXCEL_PROFILE } from './excel-template-profile.ts';
import type { ExcelResyncRequest, ExcelTemplateProfile } from '../../shared/excel/excel.ts';

export function registerExcelHandlers() {
  ipcMain.handle(ExcelIpcChannel.ChooseFile, async () => {
    try {
      return await chooseExcelFile(dialog);
    } catch (error) {
      throw new Error(formatIpcError(error));
    }
  });

  ipcMain.handle(ExcelIpcChannel.CheckFile, async (_event, filePath: string) => {
    try {
      return checkExcelFile(filePath);
    } catch (error) {
      throw new Error(formatIpcError(error));
    }
  });

  ipcMain.handle(ExcelIpcChannel.OpenFile, async (_event, filePath: string) => {
    try {
      return await openExcelFile(filePath, shell);
    } catch (error) {
      throw new Error(formatIpcError(error));
    }
  });

  ipcMain.handle(
    ExcelIpcChannel.ParsePreview,
    async (
      _event,
      payload: { sourcePath: string; profile?: ExcelTemplateProfile }
    ) => {
      try {
        return await parseExcelOrderPreview(
          payload.sourcePath,
          payload.profile ?? PRODUCTION_ORDER_EXCEL_PROFILE
        );
      } catch (error) {
        throw new Error(formatIpcError(error));
      }
    }
  );

  ipcMain.handle(
    ExcelIpcChannel.RelocateFile,
    async (_event, payload: { oldPath: string; orderId?: number }) => {
      try {
        const db = getActiveDb();
        return await relocateExcelFile({
          oldPath: payload.oldPath,
          chooseFile: () => chooseExcelFile(dialog),
          isPathKeyUsed: (pathKey) =>
            isOrderExcelPathKeyUsed(db, pathKey, payload.orderId),
        });
      } catch (error) {
        throw new Error(formatIpcError(error));
      }
    }
  );

  ipcMain.handle(
    ExcelIpcChannel.ResyncPreview,
    async (_event, payload: ExcelResyncRequest) => {
      try {
        return await createResyncPreview({
          ...payload,
          profile: payload.profile ?? PRODUCTION_ORDER_EXCEL_PROFILE,
        });
      } catch (error) {
        throw new Error(formatIpcError(error));
      }
    }
  );
}
