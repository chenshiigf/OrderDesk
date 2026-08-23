import type { ExcelTemplateProfile } from '../../shared/excel/excel.ts';

/**
 * Confirmed profile for the filled order sample supplied by the user.
 *
 * The total row is intentionally resolved by the explicit B-column "合计"
 * anchor instead of a fixed row number because the detail row count changes.
 */
export const PRODUCTION_ORDER_EXCEL_PROFILE: ExcelTemplateProfile = {
  id: 'quanto-order-sheet-v1',
  worksheet: { name: 'Sheet1' },
  fields: {
    customerName: { cell: 'H2' },
    orderDate: { cell: 'K2', transform: 'strip-order-label' },
    totalBoxes: {
      rowAnchor: { column: 'B', labels: ['合计'] },
      valueColumn: 'E',
    },
    totalAmountFen: {
      rowAnchor: { column: 'B', labels: ['合计'] },
      valueColumn: 'J',
    },
  },
};
