import { assertValidLocalDate, parseYuanAmountFen } from '../orders/order.ts';

export type ExcelFileExtension = '.xlsx' | '.xlsm';

export interface ExcelPathInfo {
  path: string;
  filename: string;
  extension: ExcelFileExtension;
  pathKey: string;
}

export type ExcelFileSelection =
  | { status: 'cancelled' }
  | (ExcelPathInfo & { status: 'selected' });

export interface ExcelFileStatus {
  exists: boolean;
  path: string;
  filename: string;
  extension: ExcelFileExtension;
  size: number | null;
  lastModified: number | null;
}

export type ExcelRelocationResult =
  | { status: 'cancelled'; oldPath: string }
  | ({ status: 'relocated'; oldPath: string } & ExcelPathInfo);

export interface ExcelIssue {
  code:
    | 'INVALID_PATH'
    | 'UNSUPPORTED_EXTENSION'
    | 'FILE_NOT_FOUND'
    | 'FILE_CHECK_ERROR'
    | 'OPEN_ERROR'
    | 'PATH_CONFLICT'
    | 'TEMPLATE_NOT_CONFIGURED'
    | 'WORKSHEET_NOT_FOUND'
    | 'INVALID_CELL_REFERENCE'
    | 'TEMPLATE_ANCHOR_NOT_FOUND'
    | 'TEMPLATE_ANCHOR_AMBIGUOUS'
    | 'VALIDATION_ERROR'
    | 'READ_ERROR';
  message: string;
  field?: ExcelOrderField;
}

export type ExcelOrderField =
  | 'customerName'
  | 'orderDate'
  | 'totalBoxes'
  | 'totalAmountFen';

export type ExcelValueTransform = 'strip-order-label';

export interface ExcelCellRule {
  cell: string;
  transform?: ExcelValueTransform;
}

export interface ExcelHeaderCellRule {
  header: ExcelHeaderRule;
  fallbackCell?: string;
  transform?: ExcelValueTransform;
}

export interface ExcelRowAnchorRule {
  rowAnchor: {
    column: string;
    labels: string[];
  };
  valueColumn?: string;
  valueHeader?: ExcelHeaderRule;
  transform?: ExcelValueTransform;
}

export interface ExcelHeaderRule {
  labels: string[];
  blockedLabels?: string[];
}

export type ExcelFieldRule =
  | ExcelCellRule
  | ExcelHeaderCellRule
  | ExcelRowAnchorRule;

export interface ExcelWorksheetRule {
  name?: string;
  index?: number;
}

export interface ExcelTemplateProfile {
  id: string;
  worksheet: ExcelWorksheetRule;
  fields: Record<ExcelOrderField, ExcelFieldRule>;
}

export interface ExcelOrderPreview {
  customerName: string | null;
  orderDate: string | null;
  totalBoxes: number | null;
  totalAmountFen: number | null;
  sourcePath: string;
  filename: string;
  warnings: ExcelIssue[];
  errors: ExcelIssue[];
}

export type ExcelManualCorrectionField = Extract<
  ExcelOrderField,
  'customerName' | 'orderDate' | 'totalBoxes' | 'totalAmountFen'
>;

export function isExcelManualCorrectionField(
  field: ExcelOrderField | undefined
): field is ExcelManualCorrectionField {
  return (
    field === 'customerName' ||
    field === 'orderDate' ||
    field === 'totalBoxes' ||
    field === 'totalAmountFen'
  );
}

const RECOVERABLE_EXCEL_FIELD_ISSUE_CODES: ExcelIssue['code'][] = [
  'VALIDATION_ERROR',
  'TEMPLATE_ANCHOR_NOT_FOUND',
  'TEMPLATE_ANCHOR_AMBIGUOUS',
];

export function isExcelFieldRecognitionIssue(issue: ExcelIssue) {
  return Boolean(
    isExcelManualCorrectionField(issue.field) &&
      RECOVERABLE_EXCEL_FIELD_ISSUE_CODES.includes(issue.code)
  );
}

export interface ExcelImportPreviewValidation {
  customerName: string;
  orderDate: string;
  errors: Partial<Record<ExcelManualCorrectionField, string>>;
  valid: boolean;
}

export interface ExcelImportTotalsValidation {
  totalBoxes: number | null;
  totalAmountFen: number | null;
  errors: Partial<Record<'totalBoxes' | 'totalAmountFen', string>>;
  valid: boolean;
}

export function validateExcelImportTotals(
  totalBoxesText: string,
  totalAmountText: string
): ExcelImportTotalsValidation {
  const errors: ExcelImportTotalsValidation['errors'] = {};
  let totalBoxes: number | null = null;
  let totalAmountFen: number | null = null;
  const boxesText = totalBoxesText.trim().replace(/,/g, '');
  const amountText = totalAmountText.trim();

  if (!boxesText) {
    errors.totalBoxes = '总箱数不能为空，请填写后再确认导入';
  } else if (!/^\d+$/.test(boxesText)) {
    errors.totalBoxes = '总箱数必须是非负整数';
  } else {
    const parsedBoxes = Number(boxesText);
    if (!Number.isSafeInteger(parsedBoxes)) {
      errors.totalBoxes = '总箱数过大，请填写合法整数';
    } else {
      totalBoxes = parsedBoxes;
    }
  }

  if (!amountText) {
    errors.totalAmountFen = '总金额不能为空，请填写后再确认导入';
  } else {
    try {
      totalAmountFen = parseYuanAmountFen(amountText);
    } catch {
      errors.totalAmountFen = '总金额格式不正确，请填写合法金额';
    }
  }

  return {
    totalBoxes,
    totalAmountFen,
    errors,
    valid: Object.keys(errors).length === 0,
  };
}

export function validateExcelImportPreviewFields(
  preview: Pick<ExcelOrderPreview, 'customerName' | 'orderDate'>
): ExcelImportPreviewValidation {
  const customerName =
    typeof preview.customerName === 'string' ? preview.customerName.trim() : '';
  const orderDate =
    typeof preview.orderDate === 'string' ? preview.orderDate.trim() : '';
  const errors: Partial<Record<ExcelManualCorrectionField, string>> = {};

  if (!customerName) {
    errors.customerName = '客户名称不能为空，请填写后再确认导入';
  }

  if (!orderDate) {
    errors.orderDate = '下单日期不能为空，请填写后再确认导入';
  } else {
    try {
      assertValidLocalDate(orderDate, 'order_date');
    } catch {
      errors.orderDate = '下单日期格式不正确，请填写有效的 YYYY-MM-DD 日期';
    }
  }

  return {
    customerName,
    orderDate,
    errors,
    valid: Object.keys(errors).length === 0,
  };
}

export interface ExcelOrderPreviewFields {
  customerName: string | null;
  orderDate: string | null;
  totalBoxes: number | null;
  totalAmountFen: number | null;
}

export interface ExcelResyncChange {
  field: ExcelOrderField;
  oldValue: string | number | null;
  newValue: string | number | null;
}

export interface ExcelResyncPreview {
  sourcePath: string;
  filename: string;
  old: ExcelOrderPreviewFields;
  new: ExcelOrderPreviewFields;
  changes: ExcelResyncChange[];
  hasChanges: boolean;
  warnings: ExcelIssue[];
  errors: ExcelIssue[];
}

export interface ExcelResyncRequest {
  sourcePath: string;
  profile?: ExcelTemplateProfile;
  currentOrder: ExcelOrderPreviewFields;
}
