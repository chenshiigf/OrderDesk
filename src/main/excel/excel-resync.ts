import { parseExcelOrderPreview } from './excel-parser.ts';
import type {
  ExcelOrderField,
  ExcelOrderPreviewFields,
  ExcelResyncPreview,
  ExcelTemplateProfile,
} from '../../shared/excel/excel.ts';

export type ResyncOrderFields = ExcelOrderPreviewFields;

export async function createResyncPreview(input: {
  sourcePath: string;
  profile?: ExcelTemplateProfile;
  currentOrder: ResyncOrderFields;
}): Promise<ExcelResyncPreview> {
  const parsed = await parseExcelOrderPreview(input.sourcePath, input.profile);
  const oldValues: ExcelOrderPreviewFields = {
    customerName: input.currentOrder.customerName,
    orderDate: input.currentOrder.orderDate,
    totalBoxes: input.currentOrder.totalBoxes,
    totalAmountFen: input.currentOrder.totalAmountFen,
  };
  const newValues: ExcelOrderPreviewFields = {
    customerName: parsed.customerName,
    orderDate: parsed.orderDate,
    totalBoxes: parsed.totalBoxes,
    totalAmountFen: parsed.totalAmountFen,
  };
  const changes = (['customerName', 'orderDate', 'totalBoxes', 'totalAmountFen'] as ExcelOrderField[])
    .filter((field) => newValues[field] !== null && oldValues[field] !== newValues[field])
    .map((field) => ({
      field,
      oldValue: oldValues[field],
      newValue: newValues[field],
    }));

  return {
    sourcePath: parsed.sourcePath,
    filename: parsed.filename,
    old: oldValues,
    new: newValues,
    changes,
    hasChanges: changes.length > 0,
    warnings: parsed.warnings,
    errors: parsed.errors,
  };
}
