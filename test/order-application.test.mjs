import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ExcelJS from 'exceljs';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';

import {
  PRODUCTION_ORDER_EXCEL_PROFILE,
} from '../src/main/excel-template-profile.ts';
import { parseExcelOrderPreview } from '../src/main/excel-parser.ts';
import {
  createOrderFromPreview,
  deleteOrder,
  listOrders,
  relocateOrderExcelFile,
  updateOrderDetails,
  updateOrderNote,
} from '../src/main/order-service.ts';
import {
  createOrder,
  recordOrderTransaction,
} from '../src/main/order-core.ts';
import {
  formatFenCurrency,
  formatOrderDateDisplay,
  isOrderFinancialAmountVisible,
  shouldConfirmOrderAmountEdit,
} from '../src/shared/order.ts';

const migrationsFolder = path.join(process.cwd(), 'drizzle');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quanto-order-v1-'));
const fixturePath = path.join(tempDir, '翰禾订单.xlsx');

async function writeProductionFixture(filePath, options = {}) {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet(options.worksheetName ?? 'Sheet1');
  const layout = {
    image: 'C',
    size: 'D',
    boxes: 'E',
    unitPrice: 'F',
    amount: 'J',
    ...(options.layout ?? {}),
  };
  worksheet.getCell('H2').value = options.customerName ?? '翰禾';
  worksheet.getCell('K2').value = options.orderDate ?? '2026.8.17下单';
  if (options.includeHeaders) {
    const headerRow = options.headerRow ?? 4;
    const labels = {
      image: '图片',
      size: '尺寸',
      boxes: '箱数',
      unitPrice: '单价',
      amount: '总金额',
      ...(options.headerLabels ?? {}),
    };
    worksheet.getCell(`${layout.image}${headerRow}`).value = labels.image;
    worksheet.getCell(`${layout.size}${headerRow}`).value = labels.size;
    worksheet.getCell(`${layout.boxes}${headerRow}`).value = labels.boxes;
    worksheet.getCell(`${layout.unitPrice}${headerRow}`).value = labels.unitPrice;
    worksheet.getCell(`${layout.amount}${headerRow}`).value = labels.amount;
  }
  if (options.metadataHeaders) {
    worksheet.getCell('A1').value = options.metadataHeaders.customer ?? 'CUSTOMER NAME';
    worksheet.getCell('B1').value = options.metadataValues?.customer ?? 'English Customer';
    worksheet.getCell('A2').value = options.metadataHeaders.date ?? 'ORDER DATE';
    worksheet.getCell('B2').value = options.metadataValues?.date ?? '2026-08-13';
  }
  worksheet.getCell('B5').value = '70327';
  worksheet.getCell(`${layout.boxes}5`).value = 4;
  worksheet.getCell('F5').value = 4;
  worksheet.getCell('I5').value = 35;
  worksheet.getCell('B6').value = '70328';
  worksheet.getCell(`${layout.boxes}6`).value = 3;
  worksheet.getCell('F6').value = 4;
  worksheet.getCell('I6').value = 20;
  const totalRows = options.totalRows ?? [5, 6];
  const totalRow = options.totalRow ?? 7;
  if (options.anchorRows !== 'missing') {
    for (const row of options.anchorRows ?? [totalRow]) {
      worksheet.getCell(`B${row}`).value = '合计：';
      worksheet.getCell(`${layout.boxes}${row}`).value = {
        formula: `SUM(${layout.boxes}5:${layout.boxes}${row - 1})`,
        result: options.totalBoxes ?? totalRows.reduce((sum, sourceRow) => sum + (worksheet.getCell(`${layout.boxes}${sourceRow}`).value ?? 0), 0),
      };
      worksheet.getCell(`${layout.amount}${row}`).value = {
        formula: `SUM(${layout.amount}5:${layout.amount}${row - 1})`,
        result: options.totalAmountYuan ?? 20536.800000000003,
      };
    }
  }
  await workbook.xlsx.writeFile(filePath);
}

function openTestDatabase() {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  const db = drizzle(sqlite);
  migrate(db, { migrationsFolder });
  return { db, sqlite };
}

function closeTestDatabase(sqlite) {
  sqlite.close();
}

function previewFor(overrides = {}) {
  const sourcePath = path.join(tempDir, overrides.filename ?? 'service-order.xlsx');
  if (!fs.existsSync(sourcePath)) {
    fs.writeFileSync(sourcePath, 'fixture');
  }
  return {
    customerName: '测试客户',
    orderDate: '2026-08-17',
    totalBoxes: 7,
    totalAmountFen: 2_000_000,
    sourcePath,
    filename: path.basename(sourcePath),
    warnings: [],
    errors: [],
    ...overrides,
  };
}

test.before(async () => {
  await writeProductionFixture(fixturePath);
});

test.after(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('生产 profile 按动态合计行解析真实订单四个字段', async () => {
  const preview = await parseExcelOrderPreview(
    fixturePath,
    PRODUCTION_ORDER_EXCEL_PROFILE
  );
  assert.equal(preview.customerName, '翰禾');
  assert.equal(preview.orderDate, '2026-08-17');
  assert.equal(preview.totalBoxes, 7);
  assert.equal(preview.totalAmountFen, 2_053_680);
  assert.deepEqual(preview.errors, []);
});

test('配置工作表不存在时回退到工作表1并继续识别订单字段', async () => {
  const fallbackPath = path.join(tempDir, 'external-worksheet-name.xlsx');
  await writeProductionFixture(fallbackPath, {
    worksheetName: '工作表1',
    includeHeaders: true,
    layout: { boxes: 'D', amount: 'I', size: 'J' },
    headerLabels: {
      boxes: '箱数\nCTNS',
      amount: '总金额\nAMOUNT',
      size: '尺寸\nsize',
    },
    totalRow: 7,
    totalBoxes: 32,
    totalAmountYuan: 3404,
  });
  const preview = await parseExcelOrderPreview(
    fallbackPath,
    PRODUCTION_ORDER_EXCEL_PROFILE
  );
  assert.equal(preview.customerName, '翰禾');
  assert.equal(preview.orderDate, '2026-08-17');
  assert.equal(preview.totalBoxes, 32);
  assert.equal(preview.totalAmountFen, 340_400);
  assert.equal(
    preview.errors.some((issue) => issue.code === 'WORKSHEET_NOT_FOUND'),
    false
  );
});

test('生产 profile 按表头识别两种商品列顺序', async () => {
  const sizeBeforeAmountPath = path.join(tempDir, 'size-before-amount.xlsx');
  await writeProductionFixture(sizeBeforeAmountPath, {
    includeHeaders: true,
    layout: { amount: 'G' },
  });
  const sizeBeforeAmount = await parseExcelOrderPreview(
    sizeBeforeAmountPath,
    PRODUCTION_ORDER_EXCEL_PROFILE
  );
  assert.equal(sizeBeforeAmount.totalBoxes, 7);
  assert.equal(sizeBeforeAmount.totalAmountFen, 2_053_680);
  assert.deepEqual(sizeBeforeAmount.errors, []);

  const sizeAfterAmountPath = path.join(tempDir, 'size-after-amount.xlsx');
  await writeProductionFixture(sizeAfterAmountPath, {
    includeHeaders: true,
    layout: { boxes: 'D', unitPrice: 'E', amount: 'F', size: 'G' },
    headerLabels: { boxes: '总 数 量：', amount: '合计金额' },
  });
  const sizeAfterAmount = await parseExcelOrderPreview(
    sizeAfterAmountPath,
    PRODUCTION_ORDER_EXCEL_PROFILE
  );
  assert.equal(sizeAfterAmount.totalBoxes, 7);
  assert.equal(sizeAfterAmount.totalAmountFen, 2_053_680);
  assert.deepEqual(sizeAfterAmount.errors, []);
});

test('真实样本按中英双语表头识别并使用文件名日期 fallback', async () => {
  const samplePath = path.join(tempDir, '2026-08-14.xlsx');
  await writeProductionFixture(samplePath, {
    customerName: '',
    orderDate: '2026.8',
    includeHeaders: true,
    layout: { boxes: 'D', amount: 'I', size: 'J' },
    headerLabels: {
      boxes: '箱数\nCTNS',
      amount: '总金额\nAMOUNT',
      size: '尺寸\nsize',
    },
    totalRow: 21,
    totalBoxes: 32,
    totalAmountYuan: 3404,
  });
  const preview = await parseExcelOrderPreview(
    samplePath,
    PRODUCTION_ORDER_EXCEL_PROFILE
  );
  assert.equal(preview.customerName, null);
  assert.equal(preview.orderDate, '2026-08-14');
  assert.equal(preview.totalBoxes, 32);
  assert.equal(preview.totalAmountFen, 340_400);
  assert.deepEqual(preview.errors, []);
  assert.ok(preview.warnings.some((issue) => issue.field === 'customerName'));
});

test('生产 profile 识别英文客户和日期表头', async () => {
  const metadataPath = path.join(tempDir, 'metadata.xlsx');
  await writeProductionFixture(metadataPath, {
    includeHeaders: true,
    metadataHeaders: { customer: 'CUSTOMER NAME', date: 'ORDER DATE' },
    metadataValues: { customer: '双语客户', date: '2026/08/13' },
  });
  const preview = await parseExcelOrderPreview(
    metadataPath,
    PRODUCTION_ORDER_EXCEL_PROFILE
  );
  assert.equal(preview.customerName, '双语客户');
  assert.equal(preview.orderDate, '2026-08-13');
  assert.equal(preview.totalBoxes, 7);
  assert.equal(preview.totalAmountFen, 2_053_680);
  assert.deepEqual(preview.errors, []);
});

test('PRICE 或尺寸表头不会被固定 J 列 fallback 误判为总金额', async () => {
  const pricePath = path.join(tempDir, 'price-only.xlsx');
  await writeProductionFixture(pricePath, {
    includeHeaders: true,
    headerLabels: { amount: 'PRICE' },
  });
  const pricePreview = await parseExcelOrderPreview(
    pricePath,
    PRODUCTION_ORDER_EXCEL_PROFILE
  );
  assert.equal(pricePreview.totalAmountFen, null);
  assert.ok(pricePreview.warnings.some((issue) => issue.field === 'totalAmountFen'));

  const sizePath = path.join(tempDir, 'size-only.xlsx');
  await writeProductionFixture(sizePath, {
    includeHeaders: true,
    headerLabels: { amount: '尺寸' },
  });
  const sizePreview = await parseExcelOrderPreview(
    sizePath,
    PRODUCTION_ORDER_EXCEL_PROFILE
  );
  assert.equal(sizePreview.totalAmountFen, null);
  assert.ok(sizePreview.warnings.some((issue) => issue.field === 'totalAmountFen'));
});

test('QTY 不会在没有明确表头时被固定 E 列 fallback 误判为总箱数', async () => {
  const qtyPath = path.join(tempDir, 'qty-only.xlsx');
  await writeProductionFixture(qtyPath, {
    includeHeaders: true,
    headerLabels: { boxes: 'QTY' },
  });
  const preview = await parseExcelOrderPreview(
    qtyPath,
    PRODUCTION_ORDER_EXCEL_PROFILE
  );
  assert.equal(preview.totalBoxes, null);
  assert.ok(preview.warnings.some((issue) => issue.field === 'totalBoxes'));
});

test('Excel 完整日期优先于文件名日期', async () => {
  const pathWithDate = path.join(tempDir, '2026-08-14-content-date.xlsx');
  await writeProductionFixture(pathWithDate, { orderDate: '2026.08.15下单' });
  const preview = await parseExcelOrderPreview(
    pathWithDate,
    PRODUCTION_ORDER_EXCEL_PROFILE
  );
  assert.equal(preview.orderDate, '2026-08-15');
});

test('文件名日期 fallback 支持点号和下划线分隔符', async () => {
  for (const filename of ['2026.08.14.xlsx', '2026_08_14.xlsx']) {
    const samplePath = path.join(tempDir, filename);
    await writeProductionFixture(samplePath, { orderDate: '2026.8' });
    const preview = await parseExcelOrderPreview(
      samplePath,
      PRODUCTION_ORDER_EXCEL_PROFILE
    );
    assert.equal(preview.orderDate, '2026-08-14');
  }
});

test('四项自动识别均失败后人工补齐仍可确认导入', async () => {
  const allMissingPath = path.join(tempDir, 'all-fields-missing.xlsx');
  await writeProductionFixture(allMissingPath, {
    customerName: '',
    orderDate: '',
    totalBoxes: 'not-a-number',
    totalAmountYuan: 'not-an-amount',
  });
  const parsed = await parseExcelOrderPreview(
    allMissingPath,
    PRODUCTION_ORDER_EXCEL_PROFILE
  );
  assert.equal(parsed.customerName, null);
  assert.equal(parsed.orderDate, null);
  assert.equal(parsed.totalBoxes, null);
  assert.equal(parsed.totalAmountFen, null);

  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrderFromPreview(db, {
      preview: {
        ...parsed,
        customerName: '人工客户',
        orderDate: '2026-08-14',
        totalBoxes: 32,
        totalAmountFen: 340_400,
      },
      note: null,
    });
    assert.equal(created.order.customerName, '人工客户');
    assert.equal(created.order.orderDate, '2026-08-14');
    assert.equal(created.order.totalBoxes, 32);
    assert.equal(created.order.totalAmountFen, 340_400);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('fallback 工作表四项均未识别时人工补齐仍可确认导入', async () => {
  const fallbackAllMissingPath = path.join(
    tempDir,
    'external-worksheet-all-fields-missing.xlsx'
  );
  await writeProductionFixture(fallbackAllMissingPath, {
    worksheetName: '工作表1',
    customerName: '',
    orderDate: '2026.6.',
    anchorRows: 'missing',
  });
  const parsed = await parseExcelOrderPreview(
    fallbackAllMissingPath,
    PRODUCTION_ORDER_EXCEL_PROFILE
  );
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.customerName, null);
  assert.equal(parsed.orderDate, null);
  assert.equal(parsed.totalBoxes, null);
  assert.equal(parsed.totalAmountFen, null);

  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrderFromPreview(db, {
      preview: {
        ...parsed,
        customerName: '人工客户',
        orderDate: '2026-08-01',
        totalBoxes: 50,
        totalAmountFen: 555_500,
      },
      note: null,
    });
    assert.equal(created.order.customerName, '人工客户');
    assert.equal(created.order.orderDate, '2026-08-01');
    assert.equal(created.order.totalBoxes, 50);
    assert.equal(created.order.totalAmountFen, 555_500);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('生产 profile 找不到或找到多个合计行时拒绝猜测', async () => {
  const missingPath = path.join(tempDir, 'missing-total.xlsx');
  await writeProductionFixture(missingPath, { anchorRows: 'missing' });
  const missing = await parseExcelOrderPreview(
    missingPath,
    PRODUCTION_ORDER_EXCEL_PROFILE
  );
  assert.deepEqual(missing.errors, []);
  assert.ok(missing.warnings.some((issue) => issue.field === 'totalBoxes'));
  assert.ok(missing.warnings.some((issue) => issue.field === 'totalAmountFen'));

  const ambiguousPath = path.join(tempDir, 'ambiguous-total.xlsx');
  await writeProductionFixture(ambiguousPath, { anchorRows: [7, 8] });
  const ambiguous = await parseExcelOrderPreview(
    ambiguousPath,
    PRODUCTION_ORDER_EXCEL_PROFILE
  );
  assert.ok(ambiguous.warnings.some((issue) => /总箱数|totalBoxes/.test(issue.message)));
  assert.ok(ambiguous.warnings.some((issue) => /总金额|totalAmountFen/.test(issue.message)));
});

test('Order service 只在预览确认后创建订单并返回派生金额', async () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrderFromPreview(db, previewFor());
    assert.equal(created.order.customerName, '测试客户');
    assert.equal(created.order.status, 'PENDING_CONFIRMATION');
    assert.equal(created.balance.dueFen, 2_000_000);

    recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'PAYMENT',
      amountFen: 500_000,
    });
    recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'DEDUCTION',
      amountFen: 100_000,
    });
    const listed = listOrders(db, { today: '2026-08-20' });
    assert.equal(listed.orders[0].paidAmountFen, 500_000);
    assert.equal(listed.orders[0].deductionAmountFen, 100_000);
    assert.equal(listed.orders[0].dueAmountFen, 1_400_000);
    assert.equal(listed.orders[0].displayDate, '08-17 下单·3天');
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('客户解析失败但人工填写后仍可确认导入', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrderFromPreview(db, previewFor({
      customerName: '人工确认客户',
      errors: [{
        code: 'VALIDATION_ERROR',
        field: 'customerName',
        message: 'Customer name is required',
      }],
    }));
    assert.equal(created.order.customerName, '人工确认客户');
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('下单日期解析失败但人工填写后仍可确认导入', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrderFromPreview(db, previewFor({
      orderDate: '2026-08-21',
      errors: [{
        code: 'VALIDATION_ERROR',
        field: 'orderDate',
        message: 'Date value is invalid',
      }],
    }));
    assert.equal(created.order.orderDate, '2026-08-21');
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('总箱数解析失败但人工填写后仍可确认导入', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrderFromPreview(db, previewFor({
      totalBoxes: 8,
      errors: [{
        code: 'VALIDATION_ERROR',
        field: 'totalBoxes',
        message: 'Total boxes is invalid',
      }],
    }));
    assert.equal(created.order.totalBoxes, 8);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('总金额解析失败但人工填写后仍可确认导入', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrderFromPreview(db, previewFor({
      totalAmountFen: 2_500_050,
      errors: [{
        code: 'VALIDATION_ERROR',
        field: 'totalAmountFen',
        message: 'Amount is invalid',
      }],
    }));
    assert.equal(created.order.totalAmountFen, 2_500_050);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('人工修改识别出的总箱数和总金额后保存最终人工值', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrderFromPreview(db, previewFor({
      totalBoxes: 9,
      totalAmountFen: 3_000_100,
    }));
    assert.equal(created.order.totalBoxes, 9);
    assert.equal(created.order.totalAmountFen, 3_000_100);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('人工填写非法下单日期时不能确认导入', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    assert.throws(
      () => createOrderFromPreview(db, previewFor({ orderDate: '2026-02-30' })),
      /下单日期格式不正确/
    );
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('客户和下单日期都缺失时不能确认导入', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    assert.throws(
      () => createOrderFromPreview(db, previewFor({
        customerName: null,
        orderDate: null,
        errors: [
          { code: 'VALIDATION_ERROR', field: 'customerName', message: 'required' },
          { code: 'VALIDATION_ERROR', field: 'orderDate', message: 'required' },
        ],
      })),
      /客户名称不能为空.*下单日期不能为空/
    );
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('人工修改客户和日期后保存最终确认值并去除前后空格', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrderFromPreview(db, previewFor({
      customerName: '  人工修改客户  ',
      orderDate: ' 2026-08-22 ',
    }));
    assert.equal(created.order.customerName, '人工修改客户');
    assert.equal(created.order.orderDate, '2026-08-22');
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('Order service 拒绝带解析错误或重复 Excel 路径的创建', async () => {
  const { db, sqlite } = openTestDatabase();
  try {
    assert.throws(
      () => createOrderFromPreview(db, previewFor({ errors: [{ code: 'VALIDATION_ERROR', message: 'bad' }] })),
      /preview|error/i
    );
    createOrderFromPreview(db, previewFor());
    assert.throws(() => createOrderFromPreview(db, previewFor()), /excel path/i);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('Order service 删除订单时保留原始 Excel 并清理关联工作台数据', () => {
  const { db, sqlite } = openTestDatabase();
  const excelPath = path.join(tempDir, 'delete-order-original.xlsx');
  const excelContents = 'original Excel placeholder';
  fs.writeFileSync(excelPath, excelContents);
  try {
    const created = createOrder(db, {
      customerName: '待删除客户',
      orderDate: '2026-08-23',
      totalBoxes: 2,
      totalAmountFen: 555_500,
      note: '待删除备注',
      excelPath,
      excelFilename: path.basename(excelPath),
    });
    recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'PAYMENT',
      amountFen: 100,
    });
    recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'DEDUCTION',
      amountFen: 50,
    });

    const result = deleteOrder(db, created.order.id);
    assert.deepEqual(result, { deleted: true });
    assert.equal(
      sqlite.prepare('SELECT COUNT(*) AS count FROM orders WHERE id = ?').get(created.order.id).count,
      0
    );
    assert.equal(
      sqlite
        .prepare('SELECT COUNT(*) AS count FROM order_transactions WHERE order_id = ?')
        .get(created.order.id).count,
      0
    );
    assert.equal(
      sqlite
        .prepare('SELECT COUNT(*) AS count FROM order_status_history WHERE order_id = ?')
        .get(created.order.id).count,
      0
    );
    assert.equal(fs.existsSync(excelPath), true);
    assert.equal(fs.readFileSync(excelPath, 'utf8'), excelContents);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('Order service 编辑订单保存最终四字段并保留流水和 Excel 原件', () => {
  const { db, sqlite } = openTestDatabase();
  const excelPath = path.join(tempDir, 'edit-order-original.xlsx');
  const excelContents = 'original Excel content';
  fs.writeFileSync(excelPath, excelContents);
  try {
    const created = createOrder(db, {
      customerName: '原客户',
      orderDate: '2026-08-17',
      deliveryDate: '2026-08-20',
      totalBoxes: 7,
      totalAmountFen: 2_000_000,
      excelPath,
      excelFilename: path.basename(excelPath),
    });
    recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'PAYMENT',
      amountFen: 500_000,
    });
    recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'DEDUCTION',
      amountFen: 100_000,
    });
    const beforeHistory = sqlite
      .prepare('SELECT from_status, to_status FROM order_status_history WHERE order_id = ? ORDER BY id')
      .all(created.order.id);
    const beforeTransactions = sqlite
      .prepare('SELECT id, type, amount_fen, note FROM order_transactions WHERE order_id = ? ORDER BY id')
      .all(created.order.id);

    const updated = updateOrderDetails(db, {
      orderId: created.order.id,
      customerName: '  新客户  ',
      orderDate: '2026-08-23',
      totalBoxes: 9,
      totalAmountFen: 2_500_050,
    }, '2026-08-24');

    assert.equal(updated.customerName, '新客户');
    assert.equal(updated.orderDate, '2026-08-23');
    assert.equal(updated.totalBoxes, 9);
    assert.equal(updated.totalAmountFen, 2_500_050);
    assert.equal(updated.paidAmountFen, 500_000);
    assert.equal(updated.deductionAmountFen, 100_000);
    assert.equal(updated.dueAmountFen, 1_900_050);
    assert.equal(updated.deliveryDate, '2026-08-20');
    assert.equal(updated.excelPath, excelPath);
    assert.deepEqual(
      sqlite
        .prepare('SELECT from_status, to_status FROM order_status_history WHERE order_id = ? ORDER BY id')
        .all(created.order.id),
      beforeHistory
    );
    assert.deepEqual(
      sqlite
        .prepare('SELECT id, type, amount_fen, note FROM order_transactions WHERE order_id = ? ORDER BY id')
        .all(created.order.id),
      beforeTransactions
    );
    assert.equal(fs.readFileSync(excelPath, 'utf8'), excelContents);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('编辑订单复用日期、箱数和金额校验', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrderFromPreview(db, previewFor({ filename: 'edit-validation.xlsx' }));
    const base = {
      orderId: created.order.id,
      customerName: '有效客户',
      orderDate: '2026-08-22',
      totalBoxes: 3,
      totalAmountFen: 100,
    };
    assert.throws(() => updateOrderDetails(db, { ...base, orderDate: '2026-02-30' }), /order_date/i);
    assert.throws(() => updateOrderDetails(db, { ...base, totalBoxes: -1 }), /total_boxes/i);
    assert.throws(() => updateOrderDetails(db, { ...base, totalAmountFen: -1 }), /total_amount_fen/i);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('只有已有流水且总金额变化时才需要编辑确认', () => {
  assert.equal(shouldConfirmOrderAmountEdit(100, 200, 1), true);
  assert.equal(shouldConfirmOrderAmountEdit(100, 100, 1), false);
  assert.equal(shouldConfirmOrderAmountEdit(100, 200, 0), false);
});

test('订单列表支持状态筛选、客户/备注搜索和状态数量', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const first = createOrder(db, {
      customerName: '翰禾',
      orderDate: '2026-08-17',
      totalBoxes: 7,
      totalAmountFen: 2_000_000,
      note: '厂家少货',
      excelPath: path.join(tempDir, 'list-one.xlsx'),
      excelFilename: 'list-one.xlsx',
    });
    createOrder(db, {
      customerName: '另一个客户',
      orderDate: '2026-08-18',
      totalBoxes: 1,
      totalAmountFen: 100,
      note: '客户延期',
      excelPath: path.join(tempDir, 'list-two.xlsx'),
      excelFilename: 'list-two.xlsx',
    });
    updateOrderNote(db, { orderId: first.order.id, note: '客户已确认' });

    const searched = listOrders(db, { search: '已确认' });
    assert.equal(searched.orders.length, 1);
    assert.equal(searched.orders[0].customerName, '翰禾');
    assert.equal(searched.counts.all, 1);

    const statusOnly = listOrders(db, {
      status: 'PENDING_CONFIRMATION',
      search: '翰禾',
    });
    assert.equal(statusOnly.orders.length, 1);
    assert.equal(statusOnly.counts.PENDING_CONFIRMATION, 1);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('备注更新和 Excel 重新定位写回订单索引', async () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const oldPath = path.join(tempDir, 'old-location.xlsx');
    const newPath = path.join(tempDir, 'new-location.xlsx');
    fs.writeFileSync(oldPath, 'old');
    fs.writeFileSync(newPath, 'new');
    const created = createOrder(db, {
      customerName: '翰禾',
      orderDate: '2026-08-17',
      totalBoxes: 7,
      totalAmountFen: 2_000_000,
      excelPath: oldPath,
      excelFilename: path.basename(oldPath),
    });
    fs.unlinkSync(oldPath);

    const relocated = await relocateOrderExcelFile(db, {
      orderId: created.order.id,
      chooseFile: async () => ({
        status: 'selected',
        path: newPath,
        filename: path.basename(newPath),
        extension: '.xlsx',
        pathKey: newPath.toLowerCase(),
      }),
    });
    assert.equal(relocated.status, 'relocated');
    assert.equal(relocated.order.excelPath, newPath);
    assert.equal(relocated.order.excelFilename, path.basename(newPath));
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('金额格式和订单日期显示使用整数分及自然日', () => {
  assert.equal(formatFenCurrency(2_053_680), '¥20,536.80');
  assert.deepEqual(
    formatOrderDateDisplay({
      orderDate: '2026-08-17',
      deliveryDate: null,
      status: 'PENDING_CONFIRMATION',
      dueAmountFen: 2_000_000,
    }, '2026-08-20'),
    {
      displayDate: '08-17 下单·3天',
      orderDateDisplay: '08-17 · 3天',
      deliveryDateDisplay: '—',
      ageDays: 3,
      debtDays: null,
    }
  );
  for (const status of ['PENDING_CONFIRMATION', 'PREPARING', 'PENDING_DELIVERY']) {
    const display = formatOrderDateDisplay({
      orderDate: '2026-08-01',
      deliveryDate: '2026-08-05',
      status,
      dueAmountFen: 1,
    }, '2026-08-21');
    assert.equal(display.debtDays, null);
    assert.doesNotMatch(display.displayDate, /欠/);
    assert.doesNotMatch(display.deliveryDateDisplay, /欠/);
    assert.equal(display.deliveryDateDisplay, '08-05 · —');
  }
  assert.deepEqual(
    formatOrderDateDisplay({
      orderDate: '2026-08-01',
      deliveryDate: '2026-08-05',
      status: 'PENDING_PAYMENT',
      dueAmountFen: 1,
    }, '2026-08-21'),
    {
      displayDate: '08-05 出货·欠16天',
      orderDateDisplay: '08-01 · 20天',
      deliveryDateDisplay: '08-05 · 欠16天',
      ageDays: 20,
      debtDays: 16,
    }
  );
  assert.deepEqual(
    formatOrderDateDisplay({
      orderDate: '2026-08-01',
      deliveryDate: '2026-08-05',
      status: 'SETTLED',
      dueAmountFen: 0,
    }, '2026-08-21'),
    {
      displayDate: '08-05 出货·已结清',
      orderDateDisplay: '08-01 · 20天',
      deliveryDateDisplay: '08-05 · 已结清',
      ageDays: 20,
      debtDays: null,
    }
  );
});

test('资金金额只在待收款和已结清状态显示', () => {
  assert.equal(isOrderFinancialAmountVisible('PENDING_CONFIRMATION'), false);
  assert.equal(isOrderFinancialAmountVisible('PREPARING'), false);
  assert.equal(isOrderFinancialAmountVisible('PENDING_DELIVERY'), false);
  assert.equal(isOrderFinancialAmountVisible('PENDING_PAYMENT'), true);
  assert.equal(isOrderFinancialAmountVisible('SETTLED'), true);
});

test('共享订单模块不依赖 renderer 不可用的 Node path', () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), 'src/shared/order.ts'),
    'utf8'
  );
  assert.doesNotMatch(source, /from ['"]node:path['"]/);
});
