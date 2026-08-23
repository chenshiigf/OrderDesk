import fs from 'node:fs';
import path from 'node:path';
import { normalizeWindowsPathKey } from '../../shared/orders/order.ts';
import type {
  ExcelFileSelection,
  ExcelFileStatus,
  ExcelPathInfo,
  ExcelRelocationResult,
} from '../../shared/excel/excel.ts';

export interface ExcelFileSystem {
  existsSync(filePath: string): boolean;
  statSync(filePath: string): { size: number; mtimeMs: number };
}

export interface ExcelDialog {
  showOpenDialog(options: {
    properties: Array<'openFile'>;
    filters: Array<{ name: string; extensions: string[] }>;
  }): Promise<{ canceled: boolean; filePaths: string[] }>;
}

export interface ExcelShell {
  openPath(filePath: string): Promise<string>;
}

const defaultFileSystem: ExcelFileSystem = {
  existsSync: (filePath) => fs.existsSync(filePath),
  statSync: (filePath) => fs.statSync(filePath),
};

export class ExcelFileError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'ExcelFileError';
  }
}

function isAbsolutePath(filePath: string) {
  return path.win32.isAbsolute(filePath) || path.isAbsolute(filePath);
}

export function normalizeExcelPath(filePath: string): ExcelPathInfo {
  if (typeof filePath !== 'string' || filePath.trim() === '') {
    throw new ExcelFileError('INVALID_PATH', 'Excel path must not be blank');
  }
  const trimmedPath = filePath.trim();
  if (trimmedPath.includes('\0') || !isAbsolutePath(trimmedPath)) {
    throw new ExcelFileError(
      'INVALID_PATH',
      'Excel path must be an absolute path without null bytes'
    );
  }

  const extension = path.win32.extname(trimmedPath).toLowerCase();
  if (extension !== '.xlsx' && extension !== '.xlsm') {
    throw new ExcelFileError(
      'UNSUPPORTED_EXTENSION',
      'Unsupported Excel extension; only .xlsx and .xlsm files are supported'
    );
  }

  const filename = path.win32.basename(trimmedPath) || path.basename(trimmedPath);
  return {
    path: trimmedPath,
    filename,
    extension,
    pathKey: normalizeWindowsPathKey(trimmedPath),
  };
}

export async function chooseExcelFile(
  dialog: ExcelDialog
): Promise<ExcelFileSelection> {
  const result = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'Excel files', extensions: ['xlsx', 'xlsm'] }],
  });
  if (result.canceled || result.filePaths.length === 0) {
    return { status: 'cancelled' };
  }
  const info = normalizeExcelPath(result.filePaths[0]);
  return { status: 'selected', ...info };
}

export function checkExcelFile(
  filePath: string,
  fileSystem: ExcelFileSystem = defaultFileSystem
): ExcelFileStatus {
  const info = normalizeExcelPath(filePath);
  if (!fileSystem.existsSync(info.path)) {
    return {
      exists: false,
      path: info.path,
      filename: info.filename,
      extension: info.extension,
      size: null,
      lastModified: null,
    };
  }

  try {
    const stat = fileSystem.statSync(info.path);
    return {
      exists: true,
      path: info.path,
      filename: info.filename,
      extension: info.extension,
      size: stat.size,
      lastModified: stat.mtimeMs,
    };
  } catch (error) {
    throw new ExcelFileError(
      'FILE_CHECK_ERROR',
      `Unable to inspect Excel file: ${error instanceof Error ? error.message : 'unknown error'}`
    );
  }
}

export async function openExcelFile(
  filePath: string,
  shell: ExcelShell,
  fileSystem: ExcelFileSystem = defaultFileSystem
) {
  const info = normalizeExcelPath(filePath);
  if (!fileSystem.existsSync(info.path)) {
    throw new ExcelFileError('FILE_NOT_FOUND', `Excel file not found: ${info.path}`);
  }

  let openError: string;
  try {
    openError = await shell.openPath(info.path);
  } catch (error) {
    throw new ExcelFileError(
      'OPEN_ERROR',
      `Unable to open Excel file: ${error instanceof Error ? error.message : 'unknown error'}`
    );
  }
  if (openError) {
    throw new ExcelFileError('OPEN_ERROR', `Unable to open Excel file: ${openError}`);
  }
  return { opened: true as const, path: info.path };
}

export async function relocateExcelFile(input: {
  oldPath: string;
  chooseFile: () => Promise<ExcelFileSelection>;
  isPathKeyUsed: (pathKey: string) => boolean | Promise<boolean>;
  fileSystem?: ExcelFileSystem;
}): Promise<ExcelRelocationResult> {
  const fileSystem = input.fileSystem ?? defaultFileSystem;
  const oldInfo = normalizeExcelPath(input.oldPath);
  if (fileSystem.existsSync(oldInfo.path)) {
    throw new ExcelFileError(
      'RELOCATION_NOT_NEEDED',
      'The original Excel file still exists; relocation is not needed'
    );
  }

  const selected = await input.chooseFile();
  if (selected.status === 'cancelled') {
    return { status: 'cancelled', oldPath: oldInfo.path };
  }
  const newInfo = normalizeExcelPath(selected.path);
  if (!fileSystem.existsSync(newInfo.path)) {
    throw new ExcelFileError(
      'FILE_NOT_FOUND',
      `Selected Excel file not found: ${newInfo.path}`
    );
  }
  if (await input.isPathKeyUsed(newInfo.pathKey)) {
    throw new ExcelFileError(
      'PATH_CONFLICT',
      'Path conflict: the selected Excel path is already used by another order'
    );
  }
  return { status: 'relocated', oldPath: oldInfo.path, ...newInfo };
}
