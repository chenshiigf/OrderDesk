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
    customerName: {
      header: {
        labels: [
          '客户',
          '客户名称',
          '客户名',
          'CUSTOMER',
          'CUSTOMER NAME',
          '客户CUSTOMER',
          '客户名称CUSTOMER NAME',
          '客户名CUSTOMER NAME',
        ],
      },
      fallbackCell: 'H2',
    },
    orderDate: {
      header: {
        labels: [
          '日期',
          '下单日期',
          '订货日期',
          '订单日期',
          'DATE',
          'ORDER DATE',
          '下单日期DATE',
          '订单日期ORDER DATE',
        ],
      },
      fallbackCell: 'K2',
      transform: 'strip-order-label',
    },
    totalBoxes: {
      rowAnchor: { column: 'B', labels: ['合计'] },
      valueColumn: 'E',
      valueHeader: {
        labels: [
          '箱数',
          '总箱数',
          'CTNS',
          'CARTONS',
          '数量',
          '总数量',
          '件数',
          '箱',
          '箱数CTNS',
          '总箱数CTNS',
          '箱数CARTONS',
          '总箱数CARTONS',
        ],
        blockedLabels: [
          'QTY',
          'PRICE',
          'UNIT PRICE',
          '单价',
          '价格',
          '尺寸',
          'SIZE',
          '规格',
          '型号',
          '金额',
          '总金额',
          'AMOUNT',
          'TOTAL AMOUNT',
          'TOTAL',
        ],
      },
    },
    totalAmountFen: {
      rowAnchor: { column: 'B', labels: ['合计'] },
      valueColumn: 'J',
      valueHeader: {
        labels: [
          '总金额',
          '合计金额',
          '金额',
          '小计',
          'AMOUNT',
          'TOTAL AMOUNT',
          'TOTAL',
          '总金额AMOUNT',
          '总金额TOTAL AMOUNT',
          '合计金额AMOUNT',
        ],
        blockedLabels: [
          'PRICE',
          'UNIT PRICE',
          '单价',
          '价格',
          '尺寸',
          'SIZE',
          '规格',
          '型号',
          '箱数',
          '总箱数',
          'CTNS',
          'CARTONS',
          'QTY',
          '数量',
          '总数量',
          '件数',
          '箱',
        ],
      },
    },
  },
};
