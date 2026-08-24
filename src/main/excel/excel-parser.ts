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
  ExcelHeaderCellRule,
  ExcelHeaderRule,
  ExcelIssue,
  ExcelOrderField,
  ExcelOrderPreview,
  ExcelRowAnchorRule,
  ExcelTemplateProfile,
  ExcelValueTransform,
} from '../../shared/excel/excel.ts';
import { isExcelFieldRecognitionIssue } from '../../shared/excel/excel.ts';

interface WorkbookCell {
  value: unknown;
}

interface WorksheetLike {
  name: string;
  state?: 'visible' | 'hidden' | 'veryHidden';
  getCell(address: string): WorkbookCell;
  rowCount?: number;
  actualRowCount?: number;
  columnCount?: number;
  actualColumnCount?: number;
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

function isHeaderCellRule(rule: ExcelFieldRule): rule is ExcelHeaderCellRule {
  return 'header' in rule;
}

function normalizeHeaderText(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return '';
  }
  return String(value)
    .normalize('NFKC')
    .replace(/\([^)]*\)|（[^）]*）|\[[^\]]*\]|【[^】]*】/g, '')
    .replace(/\s+/g, '')
    .replace(/[：:，,。；;、|/\\_—–\-·.!！?？]/g, '')
    .trim()
    .toLowerCase();
}

function normalizeAnchorLabel(value: unknown) {
  return normalizeHeaderText(value);
}

function columnNameFromNumber(columnNumber: number) {
  let value = columnNumber;
  let name = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}

function worksheetColumnCount(worksheet: WorksheetLike) {
  const reported = Math.max(
    worksheet.actualColumnCount ?? 0,
    worksheet.columnCount ?? 0
  );
  return reported > 0 ? Math.min(reported, 256) : 100;
}

function worksheetRowCount(worksheet: WorksheetLike) {
  const reported = Math.max(
    worksheet.actualRowCount ?? 0,
    worksheet.rowCount ?? 0
  );
  return reported > 0 ? Math.min(reported, 10_000) : 1_000;
}

function findRowAnchor(
  worksheet: WorksheetLike,
  rule: ExcelRowAnchorRule,
  field: ExcelOrderField
) {
  assertColumnReference(rule.rowAnchor.column, field);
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
  return matches[0];
}

function parseHeaderColumnValue(field: ExcelOrderField, value: unknown) {
  if (field === 'totalBoxes') {
    parseTotalBoxes(value);
  } else if (field === 'totalAmountFen') {
    parseAmountFen(value);
  }
}

interface HeaderColumnCandidate {
  column: string;
  headerRow: number;
  aliasRank: number;
  contentScore: number;
  value: unknown;
}

interface HeaderColumnSearchResult {
  candidates: HeaderColumnCandidate[];
  hasHeaderMatch: boolean;
}

function findHeaderColumnCandidates(
  worksheet: WorksheetLike,
  rule: ExcelHeaderRule,
  field: ExcelOrderField,
  anchorRow: number
): HeaderColumnSearchResult {
  const labels = rule.labels.map(normalizeHeaderText).filter(Boolean);
  if (labels.length === 0) {
    throw errorIssue(
      'TEMPLATE_ANCHOR_NOT_FOUND',
      `No usable header labels were configured for ${field}`,
      field
    );
  }

  const candidates: HeaderColumnCandidate[] = [];
  let hasHeaderMatch = false;
  const maxColumn = worksheetColumnCount(worksheet);
  for (let row = 1; row < anchorRow; row += 1) {
    for (let columnNumber = 1; columnNumber <= maxColumn; columnNumber += 1) {
      const column = columnNameFromNumber(columnNumber);
      const header = normalizeHeaderText(
        unwrapCellValue(worksheet.getCell(`${column}${row}`).value)
      );
      const aliasRank = labels.indexOf(header);
      if (aliasRank < 0) {
        continue;
      }
      hasHeaderMatch = true;

      const value = unwrapCellValue(
        worksheet.getCell(`${column}${anchorRow}`).value
      );
      try {
        parseHeaderColumnValue(field, value);
      } catch {
        continue;
      }

      let validValues = 0;
      let invalidValues = 0;
      for (let dataRow = row + 1; dataRow < anchorRow; dataRow += 1) {
        const dataValue = unwrapCellValue(
          worksheet.getCell(`${column}${dataRow}`).value
        );
        if (
          dataValue === null ||
          dataValue === undefined ||
          (typeof dataValue === 'string' && dataValue.trim() === '')
        ) {
          continue;
        }
        try {
          parseHeaderColumnValue(field, dataValue);
          validValues += 1;
        } catch {
          invalidValues += 1;
        }
      }

      candidates.push({
        column,
        headerRow: row,
        aliasRank,
        contentScore: validValues * 2 - invalidValues,
        value,
      });
    }
  }

  return {
    candidates: candidates.sort(
      (left, right) =>
        left.aliasRank - right.aliasRank ||
        right.contentScore - left.contentScore ||
        left.headerRow - right.headerRow ||
        left.column.localeCompare(right.column)
    ),
    hasHeaderMatch,
  };
}

function hasBlockedHeaderInColumn(
  worksheet: WorksheetLike,
  rule: ExcelHeaderRule,
  column: string,
  beforeRow: number
) {
  const blockedLabels = new Set(
    (rule.blockedLabels ?? []).map(normalizeHeaderText).filter(Boolean)
  );
  if (blockedLabels.size === 0) return false;
  for (let row = 1; row < beforeRow; row += 1) {
    const value = normalizeHeaderText(
      unwrapCellValue(worksheet.getCell(`${column}${row}`).value)
    );
    if (blockedLabels.has(value)) return true;
  }
  return false;
}

function fallbackColumnHasOnlyExpectedContent(
  worksheet: WorksheetLike,
  column: string,
  anchorRow: number,
  field: ExcelOrderField
) {
  for (let row = 1; row < anchorRow; row += 1) {
    const value = unwrapCellValue(
      worksheet.getCell(`${column}${row}`).value
    );
    if (
      value === null ||
      value === undefined ||
      (typeof value === 'string' && value.trim() === '')
    ) {
      continue;
    }
    try {
      parseHeaderColumnValue(field, value);
    } catch {
      return false;
    }
  }
  return true;
}

interface HeaderCellCandidate {
  headerRow: number;
  headerColumn: string;
  valueAddress: string;
  aliasRank: number;
  orientationRank: number;
  value: unknown;
}

function findHeaderCellCandidates(
  worksheet: WorksheetLike,
  rule: ExcelHeaderRule,
  field: ExcelOrderField
) {
  const labels = rule.labels.map(normalizeHeaderText).filter(Boolean);
  if (labels.length === 0) {
    throw errorIssue(
      'TEMPLATE_ANCHOR_NOT_FOUND',
      `No usable header labels were configured for ${field}`,
      field
    );
  }

  const candidates: HeaderCellCandidate[] = [];
  let hasHeaderMatch = false;
  const maxRow = worksheetRowCount(worksheet);
  const maxColumn = worksheetColumnCount(worksheet);
  for (let row = 1; row <= maxRow; row += 1) {
    for (let columnNumber = 1; columnNumber <= maxColumn; columnNumber += 1) {
      const column = columnNameFromNumber(columnNumber);
      const header = normalizeHeaderText(
        unwrapCellValue(worksheet.getCell(`${column}${row}`).value)
      );
      const aliasRank = labels.indexOf(header);
      if (aliasRank < 0) continue;
      hasHeaderMatch = true;

      const adjacentCells = [
        {
          address: `${columnNameFromNumber(columnNumber + 1)}${row}`,
          orientationRank: 0,
        },
        {
          address: `${column}${row + 1}`,
          orientationRank: 1,
        },
      ];
      for (const adjacent of adjacentCells) {
        if (columnNumber === maxColumn && adjacent.orientationRank === 0) continue;
        if (row === maxRow && adjacent.orientationRank === 1) continue;
        const value = unwrapCellValue(worksheet.getCell(adjacent.address).value);
        try {
          if (field === 'customerName') {
            parseCustomerName(value);
          } else if (field === 'orderDate') {
            parseOrderDateValue(value);
          }
        } catch {
          continue;
        }
        candidates.push({
          headerRow: row,
          headerColumn: column,
          valueAddress: adjacent.address,
          aliasRank,
          orientationRank: adjacent.orientationRank,
          value,
        });
      }
    }
  }

  return {
    candidates: candidates.sort(
      (left, right) =>
        left.aliasRank - right.aliasRank ||
        left.orientationRank - right.orientationRank ||
        left.headerRow - right.headerRow ||
        left.headerColumn.localeCompare(right.headerColumn)
    ),
    hasHeaderMatch,
  };
}

function readHeaderCellValue(
  worksheet: WorksheetLike,
  rule: ExcelHeaderCellRule,
  field: ExcelOrderField
) {
  const search = findHeaderCellCandidates(worksheet, rule.header, field);
  const bestOrientationRank = search.candidates.length > 0
    ? search.candidates[0].orientationRank
    : null;
  const bestCandidates = bestOrientationRank === null
    ? []
    : search.candidates.filter(
      (candidate) => candidate.orientationRank === bestOrientationRank
    );
  if (bestCandidates.length > 1) {
    throw errorIssue(
      'TEMPLATE_ANCHOR_AMBIGUOUS',
      `Header for ${field} matches multiple value cells: ${bestCandidates
        .map((candidate) => candidate.valueAddress)
        .join(', ')}`,
      field
    );
  }
  if (bestCandidates.length === 1) {
    return bestCandidates[0].value;
  }
  if (search.hasHeaderMatch) {
    throw errorIssue(
      'VALIDATION_ERROR',
      `Header for ${field} was found, but its adjacent value is invalid`,
      field
    );
  }
  if (!rule.fallbackCell) {
    throw errorIssue(
      'TEMPLATE_ANCHOR_NOT_FOUND',
      `Configured header was not found for ${field}`,
      field
    );
  }
  assertCellReference(rule.fallbackCell, field);
  return unwrapCellValue(worksheet.getCell(rule.fallbackCell).value);
}

function readRowAnchorValue(
  worksheet: WorksheetLike,
  rule: ExcelRowAnchorRule,
  field: ExcelOrderField
) {
  const anchorRow = findRowAnchor(worksheet, rule, field);
  if (rule.valueHeader) {
    const search = findHeaderColumnCandidates(
      worksheet,
      rule.valueHeader,
      field,
      anchorRow
    );
    const candidates = search.candidates;
    if (candidates.length > 0) {
      if (candidates.length > 1) {
        throw errorIssue(
          'TEMPLATE_ANCHOR_AMBIGUOUS',
          `Header for ${field} matches multiple columns: ${candidates
            .map((candidate) => candidate.column)
            .join(', ')}`,
          field
        );
      }
      assertColumnReference(candidates[0].column, field);
      return candidates[0].value;
    }
    if (search.hasHeaderMatch) {
      throw errorIssue(
        'VALIDATION_ERROR',
        `Header for ${field} was found, but its total row value is invalid`,
        field
      );
    }
  }

  if (!rule.valueColumn) {
    throw errorIssue(
      'TEMPLATE_ANCHOR_NOT_FOUND',
      `Configured value header was not found for ${field}`,
      field
    );
  }
  assertColumnReference(rule.valueColumn, field);
  if (
    rule.valueHeader &&
    hasBlockedHeaderInColumn(
      worksheet,
      rule.valueHeader,
      rule.valueColumn,
      anchorRow
    )
  ) {
    throw errorIssue(
      'TEMPLATE_ANCHOR_NOT_FOUND',
      `Configured fallback column ${rule.valueColumn} is marked as another field`,
      field
    );
  }
  const value = unwrapCellValue(
    worksheet.getCell(`${rule.valueColumn}${anchorRow}`).value
  );
  try {
    parseHeaderColumnValue(field, value);
  } catch {
    throw errorIssue(
      'VALIDATION_ERROR',
      `Configured fallback value for ${field} is invalid`,
      field
    );
  }
  if (
    rule.valueHeader &&
    !fallbackColumnHasOnlyExpectedContent(
      worksheet,
      rule.valueColumn,
      anchorRow,
      field
    )
  ) {
    throw errorIssue(
      'TEMPLATE_ANCHOR_NOT_FOUND',
      `Configured fallback column ${rule.valueColumn} does not contain consistent ${field} values`,
      field
    );
  }
  return value;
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

const EXCEL_FIELD_LABELS: Record<ExcelOrderField, string> = {
  customerName: '客户名称',
  orderDate: '下单日期',
  totalBoxes: '总箱数',
  totalAmountFen: '总金额',
};

function appendPreviewIssue(preview: ExcelOrderPreview, issue: ExcelIssue) {
  if (isExcelFieldRecognitionIssue(issue) && issue.field) {
    preview.warnings.push({
      ...issue,
      message: `${EXCEL_FIELD_LABELS[issue.field]}未识别，需要手动填写`,
    });
    return;
  }
  preview.errors.push(issue);
}

function parseFilenameDate(filename: string) {
  const match = /(?:^|[^\d])(\d{4})[-_.](\d{1,2})[-_.](\d{1,2})(?=$|[^\d])/.exec(
    filename
  );
  if (!match) return null;
  try {
    return datePartsToText(Number(match[1]), Number(match[2]), Number(match[3]));
  } catch {
    return null;
  }
}

function getWorksheet(workbook: WorkbookLike, profile: ExcelTemplateProfile) {
  let configuredWorksheet: WorksheetLike | undefined;
  if (profile.worksheet.name) {
    configuredWorksheet = workbook.worksheets.find(
      (worksheet) => worksheet.name === profile.worksheet.name
    );
  } else if (profile.worksheet.index !== undefined) {
    configuredWorksheet = workbook.worksheets[profile.worksheet.index];
  }
  if (configuredWorksheet) {
    return configuredWorksheet;
  }

  // External workbooks often use a different worksheet name. Once the
  // configured worksheet is unavailable, use the first visible worksheet so
  // field recognition can continue and the user can manually complete the
  // preview. Hidden sheets are not suitable fallback candidates.
  return workbook.worksheets.find(
    (worksheet) => worksheet.state !== 'hidden' && worksheet.state !== 'veryHidden'
  );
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
        errorIssue('WORKSHEET_NOT_FOUND', '工作簿中没有可用的可见工作表')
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
        } else if (isHeaderCellRule(fieldRule)) {
          rawValue = readHeaderCellValue(worksheet, fieldRule, field);
        } else {
          rawValue = readRowAnchorValue(worksheet, fieldRule, field);
        }
        rawValues.set(field, applyValueTransform(rawValue, fieldRule.transform));
      } catch (error) {
        if (isRecordWithStringCode(error)) {
          appendPreviewIssue(preview, error as unknown as ExcelIssue);
        } else {
          appendPreviewIssue(
            preview,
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
        appendPreviewIssue(
          preview,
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

  if (preview.errors.length === 0 && preview.orderDate === null) {
    const filenameDate = parseFilenameDate(preview.filename);
    if (filenameDate) {
      preview.orderDate = filenameDate;
      preview.warnings = preview.warnings.filter(
        (issue) => issue.field !== 'orderDate'
      );
      preview.warnings.push({
        code: 'VALIDATION_ERROR',
        message: `Excel 内容未识别完整日期，已使用文件名日期 ${filenameDate}`,
        field: 'orderDate',
      });
    }
  }

  return preview;
}
