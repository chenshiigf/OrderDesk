import ExcelJS from 'exceljs';
import { assertValidLocalDate } from '../../shared/orders/order.ts';
import {
  checkExcelFile,
  ExcelFileError as ExcelFileErrorClass,
  normalizeExcelPath,
} from './excel-file-service.ts';
import type { ExcelFileSystem } from './excel-file-service.ts';
import type {
  ExcelFieldRule,
  ExcelIssue,
  ExcelOrderField,
  ExcelOrderPreview,
  ExcelRowAnchorRule,
  ExcelTemplateProfile,
  ExcelValueTransform,
} from '../../shared/excel/excel.ts';

interface WorkbookCell {
  value: unknown;
}

interface WorksheetLike {
  name: string;
  getCell(address: string): WorkbookCell;
  rowCount?: number;
  actualRowCount?: number;
}

interface WorkbookLike {
  worksheets: WorksheetLike[];
  xlsx: { readFile(filePath: string): Promise<void> };
}

export interface ExcelParserDependencies {
  createWorkbook?: () => WorkbookLike;
  fileSystem?: ExcelFileSystem;
}

const MAX_SAFE_FEN = BigInt(Number.MAX_SAFE_INTEGER);

function errorIssue(
  code: ExcelIssue['code'],
  message: string,
  field?: ExcelOrderField
): ExcelIssue {
  return { code, message, ...(field ? { field } : {}) };
}

function issueFromError(error: unknown): ExcelIssue {
  if (error instanceof ExcelFileErrorClass) {
    const knownCodes: ExcelIssue['code'][] = [
      'INVALID_PATH',
      'UNSUPPORTED_EXTENSION',
      'FILE_NOT_FOUND',
      'FILE_CHECK_ERROR',
      'OPEN_ERROR',
      'PATH_CONFLICT',
    ];
    const code = knownCodes.includes(error.code as ExcelIssue['code'])
      ? (error.code as ExcelIssue['code'])
      : 'READ_ERROR';
    return errorIssue(code, error.message);
  }
  return errorIssue(
    'READ_ERROR',
    `Unable to read Excel file: ${error instanceof Error ? error.message : 'unknown error'}`
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function unwrapCellValue(value: unknown): unknown {
  if (!isRecord(value)) {
    return value;
  }
  if ('result' in value) {
    return value.result;
  }
  if ('formula' in value || 'sharedFormula' in value) {
    throw new Error('Formula cell has no cached result');
  }
  if (Array.isArray(value.richText)) {
    return value.richText
      .map((part) => (isRecord(part) && typeof part.text === 'string' ? part.text : ''))
      .join('');
  }
  return value;
}

function assertCellReference(cell: string, field: ExcelOrderField) {
  if (!/^[A-Za-z]{1,3}\d+$/.test(cell)) {
    throw errorIssue('INVALID_CELL_REFERENCE', `Invalid cell reference: ${cell}`, field);
  }
}

function assertColumnReference(column: string, field: ExcelOrderField) {
  if (!/^[A-Za-z]{1,3}$/.test(column)) {
    throw errorIssue('INVALID_CELL_REFERENCE', `Invalid column reference: ${column}`, field);
  }
}

function isRecordWithStringCode(value: unknown): value is ExcelIssue {
  return (
    isRecord(value) &&
    typeof value.code === 'string' &&
    typeof value.message === 'string'
  );
}

function isCellRule(rule: ExcelFieldRule): rule is { cell: string; transform?: ExcelValueTransform } {
  return 'cell' in rule;
}

function normalizeAnchorLabel(value: unknown) {
  return typeof value === 'string'
    ? value.trim().replace(/[：:]\s*$/, '')
    : '';
}

function readRowAnchorValue(
  worksheet: WorksheetLike,
  rule: ExcelRowAnchorRule,
  field: ExcelOrderField
) {
  assertColumnReference(rule.rowAnchor.column, field);
  assertColumnReference(rule.valueColumn, field);
  const labels = new Set(rule.rowAnchor.labels.map(normalizeAnchorLabel));
  const maxRow = Math.max(worksheet.actualRowCount ?? 0, worksheet.rowCount ?? 0);
  const matches: number[] = [];
  for (let row = 1; row <= maxRow; row += 1) {
    const anchor = unwrapCellValue(
      worksheet.getCell(`${rule.rowAnchor.column}${row}`).value
    );
    if (labels.has(normalizeAnchorLabel(anchor))) {
      matches.push(row);
    }
  }
  if (matches.length === 0) {
    throw errorIssue(
      'TEMPLATE_ANCHOR_NOT_FOUND',
      `Configured template anchor was not found in column ${rule.rowAnchor.column}: ${rule.rowAnchor.labels.join(', ')}`,
      field
    );
  }
  if (matches.length !== 1) {
    throw errorIssue(
      'TEMPLATE_ANCHOR_AMBIGUOUS',
      `Configured template anchor has multiple matches in column ${rule.rowAnchor.column}: ${matches.join(', ')}`,
      field
    );
  }
  return unwrapCellValue(worksheet.getCell(`${rule.valueColumn}${matches[0]}`).value);
}

function applyValueTransform(value: unknown, transform?: ExcelValueTransform) {
  if (transform === 'strip-order-label' && typeof value === 'string') {
    return value.trim().replace(/下单\s*$/, '').trim();
  }
  return value;
}

export function parseAmountFen(value: unknown): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) {
      throw new Error('Amount must contain a non-negative number with at most 2 decimals');
    }
    const scaled = value * 100;
    const rounded = Math.round(scaled);
    if (Math.abs(scaled - rounded) > 1e-7) {
      throw new Error('Amount must contain a non-negative number with at most 2 decimals');
    }
    if (!Number.isSafeInteger(rounded) || BigInt(rounded) > MAX_SAFE_FEN) {
      throw new Error('Amount is too large');
    }
    return rounded;
  }
  if (typeof value !== 'string') {
    throw new Error('Amount must be a number or text');
  }
  const text = String(value)
    .trim()
    .replace(/^[￥¥]\s*/, '')
    .replace(/,/g, '');
  if (!/^(?:0|\d+)(?:\.\d{1,2})?$/.test(text)) {
    throw new Error('Amount must contain a non-negative number with at most 2 decimals');
  }
  const [yuanText, fenText = ''] = text.split('.');
  const fen = BigInt(yuanText) * 100n + BigInt(fenText.padEnd(2, '0') || '0');
  if (fen > MAX_SAFE_FEN) {
    throw new Error('Amount is too large');
  }
  return Number(fen);
}

function datePartsToText(year: number, month: number, day: number) {
  const value = `${year.toString().padStart(4, '0')}-${month
    .toString()
    .padStart(2, '0')}-${day.toString().padStart(2, '0')}`;
  assertValidLocalDate(value, 'order_date');
  return value;
}

export function parseOrderDateValue(value: unknown): string {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new Error('Date value is invalid');
    }
    return datePartsToText(value.getFullYear(), value.getMonth() + 1, value.getDate());
  }
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1) {
    const excelSerial = value >= 60 ? value - 1 : value;
    const utcDate = new Date(Date.UTC(1899, 11, 31 + excelSerial));
    return datePartsToText(
      utcDate.getUTCFullYear(),
      utcDate.getUTCMonth() + 1,
      utcDate.getUTCDate()
    );
  }
  if (typeof value !== 'string') {
    throw new Error('Date must be an Excel Date or date text');
  }
  const text = value.trim();
  const match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text) ??
    /^(\d{4})年(\d{1,2})月(\d{1,2})日$/.exec(text);
  if (!match) {
    throw new Error('Date must use a recognizable YYYY-MM-DD form');
  }
  return datePartsToText(Number(match[1]), Number(match[2]), Number(match[3]));
}

function parseCustomerName(value: unknown) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error('Customer name is required');
  }
  return value.trim();
}

function parseTotalBoxes(value: unknown) {
  if (typeof value !== 'number' && typeof value !== 'string') {
    throw new Error('Total boxes must be a non-negative integer');
  }
  const text = String(value).trim().replace(/,/g, '');
  if (!/^\d+$/.test(text)) {
    throw new Error('Total boxes must be a non-negative integer');
  }
  const boxes = Number(text);
  if (!Number.isSafeInteger(boxes)) {
    throw new Error('Total boxes is too large');
  }
  return boxes;
}

function getWorksheet(workbook: WorkbookLike, profile: ExcelTemplateProfile) {
  if (profile.worksheet.name) {
    return workbook.worksheets.find((worksheet) => worksheet.name === profile.worksheet.name);
  }
  if (profile.worksheet.index !== undefined) {
    return workbook.worksheets[profile.worksheet.index];
  }
  return undefined;
}

export async function parseExcelOrderPreview(
  sourcePath: string,
  profile?: ExcelTemplateProfile,
  dependencies: ExcelParserDependencies = {}
): Promise<ExcelOrderPreview> {
  const preview: ExcelOrderPreview = {
    customerName: null,
    orderDate: null,
    totalBoxes: null,
    totalAmountFen: null,
    sourcePath,
    filename: '',
    warnings: [],
    errors: [],
  };

  let fileInfo: ReturnType<typeof normalizeExcelPath>;
  try {
    fileInfo = normalizeExcelPath(sourcePath);
    preview.sourcePath = fileInfo.path;
    preview.filename = fileInfo.filename;
    const status = checkExcelFile(fileInfo.path, dependencies.fileSystem);
    if (!status.exists) {
      preview.errors.push(errorIssue('FILE_NOT_FOUND', `Excel file not found: ${fileInfo.path}`));
      return preview;
    }
  } catch (error) {
    preview.errors.push(issueFromError(error));
    return preview;
  }

  if (!profile) {
    preview.errors.push(
      errorIssue(
        'TEMPLATE_NOT_CONFIGURED',
        'No Excel template profile was provided; field positions are not guessed'
      )
    );
    return preview;
  }

  try {
    const workbook = (dependencies.createWorkbook?.() ?? new ExcelJS.Workbook()) as unknown as WorkbookLike;
    await workbook.xlsx.readFile(fileInfo.path);
    const worksheet = getWorksheet(workbook, profile);
    if (!worksheet) {
      preview.errors.push(
        errorIssue('WORKSHEET_NOT_FOUND', 'Configured worksheet was not found')
      );
      return preview;
    }

    const rawValues = new Map<ExcelOrderField, unknown>();
    for (const field of ['customerName', 'orderDate', 'totalBoxes', 'totalAmountFen'] as ExcelOrderField[]) {
      const fieldRule = profile.fields[field];
      if (!fieldRule) {
        preview.errors.push(
          errorIssue('INVALID_CELL_REFERENCE', `No cell or anchor configured for ${field}`, field)
        );
        continue;
      }
      try {
        let rawValue: unknown;
        if (isCellRule(fieldRule)) {
          assertCellReference(fieldRule.cell, field);
          rawValue = unwrapCellValue(worksheet.getCell(fieldRule.cell).value);
        } else {
          rawValue = readRowAnchorValue(worksheet, fieldRule, field);
        }
        rawValues.set(field, applyValueTransform(rawValue, fieldRule.transform));
      } catch (error) {
        if (isRecordWithStringCode(error)) {
          preview.errors.push(error as unknown as ExcelIssue);
        } else {
          preview.errors.push(
            errorIssue(
              'VALIDATION_ERROR',
              error instanceof Error ? error.message : 'Unable to read cell value',
              field
            )
          );
        }
      }
    }

    const parsers: Record<ExcelOrderField, (value: unknown) => string | number> = {
      customerName: parseCustomerName,
      orderDate: parseOrderDateValue,
      totalBoxes: parseTotalBoxes,
      totalAmountFen: parseAmountFen,
    };
    for (const field of ['customerName', 'orderDate', 'totalBoxes', 'totalAmountFen'] as ExcelOrderField[]) {
      if (!rawValues.has(field)) {
        continue;
      }
      try {
        const parsed = parsers[field](rawValues.get(field));
        preview[field] = parsed as never;
      } catch (error) {
        preview.errors.push(
          errorIssue(
            'VALIDATION_ERROR',
            error instanceof Error ? error.message : `Invalid ${field}`,
            field
          )
        );
      }
    }
  } catch (error) {
    preview.errors.push(issueFromError(error));
  }

  return preview;
}
