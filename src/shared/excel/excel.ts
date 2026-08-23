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

export interface ExcelRowAnchorRule {
  rowAnchor: {
    column: string;
    labels: string[];
  };
  valueColumn: string;
  transform?: ExcelValueTransform;
}

export type ExcelFieldRule = ExcelCellRule | ExcelRowAnchorRule;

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
