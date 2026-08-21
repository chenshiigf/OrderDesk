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
  listOrders,
  relocateOrderExcelFile,
  updateOrderNote,
} from '../src/main/order-service.ts';
import {
  createOrder,
  recordOrderTransaction,
} from '../src/main/order-core.ts';
import {
  formatFenCurrency,
  formatOrderDateDisplay,
} from '../src/shared/order.ts';

const migrationsFolder = path.join(process.cwd(), 'drizzle');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quanto-order-v1-'));
const fixturePath = path.join(tempDir, '翰禾订单.xlsx');

async function writeProductionFixture(filePath, options = {}) {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Sheet1');
  worksheet.getCell('H2').value = options.customerName ?? '翰禾';
  worksheet.getCell('K2').value = options.orderDate ?? '2026.8.17下单';
  worksheet.getCell('B5').value = '70327';
  worksheet.getCell('E5').value = 4;
  worksheet.getCell('F5').value = 4;
  worksheet.getCell('I5').value = 35;
  worksheet.getCell('B6').value = '70328';
  worksheet.getCell('E6').value = 3;
  worksheet.getCell('F6').value = 4;
  worksheet.getCell('I6').value = 20;
  const totalRows = options.totalRows ?? [5, 6];
  const totalRow = options.totalRow ?? 7;
  if (options.anchorRows !== 'missing') {
    for (const row of options.anchorRows ?? [totalRow]) {
      worksheet.getCell(`B${row}`).value = '合计：';
      worksheet.getCell(`E${row}`).value = {
        formula: `SUM(E5:E${row - 1})`,
        result: options.totalBoxes ?? totalRows.reduce((sum, sourceRow) => sum + (worksheet.getCell(`E${sourceRow}`).value ?? 0), 0),
      };
      worksheet.getCell(`J${row}`).value = {
        formula: `SUM(J5:J${row - 1})`,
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

test('生产 profile 找不到或找到多个合计行时拒绝猜测', async () => {
  const missingPath = path.join(tempDir, 'missing-total.xlsx');
  await writeProductionFixture(missingPath, { anchorRows: 'missing' });
  const missing = await parseExcelOrderPreview(
    missingPath,
    PRODUCTION_ORDER_EXCEL_PROFILE
  );
  assert.ok(missing.errors.some((issue) => /合计/.test(issue.message)));

  const ambiguousPath = path.join(tempDir, 'ambiguous-total.xlsx');
  await writeProductionFixture(ambiguousPath, { anchorRows: [7, 8] });
  const ambiguous = await parseExcelOrderPreview(
    ambiguousPath,
    PRODUCTION_ORDER_EXCEL_PROFILE
  );
  assert.ok(ambiguous.errors.some((issue) => /多个|multiple/i.test(issue.message)));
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

test('共享订单模块不依赖 renderer 不可用的 Node path', () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), 'src/shared/order.ts'),
    'utf8'
  );
  assert.doesNotMatch(source, /from ['"]node:path['"]/);
});
