import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ExcelJS from 'exceljs';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';

import { PRODUCTION_ORDER_EXCEL_PROFILE } from '../src/main/excel-template-profile.ts';
import {
  confirmOrderExcelSync,
  confirmOrderDelivery,
  listOrders,
  previewOrderExcelSync,
} from '../src/main/order-service.ts';
import {
  createOrder,
  deleteOrderTransaction,
  recordOrderTransaction,
  setOrderStatus,
} from '../src/main/order-core.ts';

const migrationsFolder = path.join(process.cwd(), 'drizzle');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quanto-order-stage4-'));
let orderSequence = 0;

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

function orderInput(overrides = {}) {
  orderSequence += 1;
  return {
    customerName: '测试客户',
    orderDate: '2026-08-01',
    deliveryDate: null,
    totalBoxes: 12,
    totalAmountFen: 2_000_000,
    note: null,
    excelPath: path.join(tempDir, `order-${orderSequence}.xlsx`),
    excelFilename: `order-${orderSequence}.xlsx`,
    ...overrides,
  };
}

function historyRows(sqlite, orderId) {
  return sqlite
    .prepare(
      'SELECT from_status, to_status FROM order_status_history WHERE order_id = ? ORDER BY id'
    )
    .all(orderId);
}

async function writeFixture(filePath, overrides = {}) {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Sheet1');
  worksheet.getCell('H2').value = overrides.customerName ?? '翰禾';
  worksheet.getCell('K2').value = overrides.orderDate ?? '2026.8.17下单';
  worksheet.getCell('B5').value = '70327';
  worksheet.getCell('E5').value = 4;
  worksheet.getCell('F5').value = 4;
  worksheet.getCell('J5').value = 10_000;
  worksheet.getCell('B6').value = '70328';
  worksheet.getCell('E6').value = 3;
  worksheet.getCell('F6').value = 4;
  worksheet.getCell('J6').value = 10_536.8;
  worksheet.getCell('B7').value = '合计：';
  worksheet.getCell('E7').value = {
    formula: 'SUM(E5:E6)',
    result: overrides.totalBoxes ?? 7,
  };
  worksheet.getCell('J7').value = {
    formula: 'SUM(J5:J6)',
    result: overrides.totalAmountYuan ?? 20_536.8,
  };
  await workbook.xlsx.writeFile(filePath);
}

test.after(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('未出货提前收完全款不自动 SETTLED，也不生成出货日期', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrder(db, orderInput());
    const paid = recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'PAYMENT',
      amountFen: 2_000_000,
    });
    assert.equal(paid.order.status, 'PENDING_CONFIRMATION');
    assert.equal(paid.order.deliveryDate, null);
    assert.deepEqual(historyRows(sqlite, created.order.id).map((row) => row.to_status), [
      'PENDING_CONFIRMATION',
    ]);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('确认出货在同一事务中记录 PENDING_PAYMENT 再自动 SETTLED', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrder(db, orderInput());
    recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'PAYMENT',
      amountFen: 2_000_000,
    });
    const shipped = confirmOrderDelivery(db, {
      orderId: created.order.id,
      deliveryDate: '2026-08-21',
    });
    assert.equal(shipped.deliveryDate, '2026-08-21');
    assert.equal(shipped.status, 'SETTLED');
    assert.deepEqual(historyRows(sqlite, created.order.id), [
      { from_status: null, to_status: 'PENDING_CONFIRMATION' },
      { from_status: 'PENDING_CONFIRMATION', to_status: 'PENDING_PAYMENT' },
      { from_status: 'PENDING_PAYMENT', to_status: 'SETTLED' },
    ]);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('确认出货日期非法时订单、日期和 history 保持不变', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrder(db, orderInput());
    assert.throws(
      () => confirmOrderDelivery(db, { orderId: created.order.id, deliveryDate: '2026-02-30' }),
      /delivery_date/i
    );
    const unchanged = sqlite
      .prepare('SELECT status, delivery_date FROM orders WHERE id = ?')
      .get(created.order.id);
    assert.deepEqual(unchanged, {
      status: 'PENDING_CONFIRMATION',
      delivery_date: null,
    });
    assert.deepEqual(historyRows(sqlite, created.order.id).map((row) => row.to_status), [
      'PENDING_CONFIRMATION',
    ]);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('确认出货在自动结清阶段失败时整个事务回滚', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrder(db, orderInput());
    recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'PAYMENT',
      amountFen: 2_000_000,
    });
    sqlite.exec(`
      CREATE TRIGGER fail_settled_history
      BEFORE INSERT ON order_status_history
      WHEN NEW.to_status = 'SETTLED'
      BEGIN
        SELECT RAISE(ABORT, 'simulated history failure');
      END;
    `);

    assert.throws(
      () => confirmOrderDelivery(db, {
        orderId: created.order.id,
        deliveryDate: '2026-08-21',
      }),
      /simulated history failure/i
    );
    const unchanged = sqlite
      .prepare('SELECT status, delivery_date FROM orders WHERE id = ?')
      .get(created.order.id);
    assert.deepEqual(unchanged, {
      status: 'PENDING_CONFIRMATION',
      delivery_date: null,
    });
    assert.deepEqual(historyRows(sqlite, created.order.id).map((row) => row.to_status), [
      'PENDING_CONFIRMATION',
    ]);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('删除 DEDUCTION 后重新计算欠款并恢复 PENDING_PAYMENT', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrder(db, orderInput({ deliveryDate: '2026-08-10' }));
    const settled = recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'DEDUCTION',
      amountFen: 2_000_000,
    });
    assert.equal(settled.order.status, 'SETTLED');
    const restored = deleteOrderTransaction(db, settled.transactions[0].id);
    assert.equal(restored.order.status, 'PENDING_PAYMENT');
    assert.equal(restored.balance.dueFen, 2_000_000);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('欠款阈值筛选与搜索、状态组合交集，计数忽略当前状态', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const oldDue = createOrder(db, orderInput({
      customerName: '翰禾老订单',
      note: '翰禾跟进',
      deliveryDate: '2026-08-01',
    }));
    setOrderStatus(db, { orderId: oldDue.order.id, status: 'PREPARING' });

    const recentDue = createOrder(db, orderInput({
      customerName: '翰禾新订单',
      deliveryDate: '2026-08-05',
    }));
    setOrderStatus(db, {
      orderId: recentDue.order.id,
      status: 'PENDING_PAYMENT',
      deliveryDate: '2026-08-05',
    });

    createOrder(db, orderInput({
      customerName: '未出货翰禾',
      deliveryDate: null,
    }));

    const settled = createOrder(db, orderInput({
      customerName: '已结清翰禾',
      deliveryDate: '2026-08-01',
    }));
    recordOrderTransaction(db, {
      orderId: settled.order.id,
      type: 'PAYMENT',
      amountFen: 2_000_000,
    });

    for (const threshold of [7, 15]) {
      const filtered = listOrders(db, {
        search: '翰禾',
        debtDaysMin: threshold,
        today: '2026-08-21',
      });
      assert.deepEqual(filtered.orders.map((order) => order.customerName).sort(), [
        '翰禾新订单',
        '翰禾老订单',
      ]);
      assert.equal(filtered.counts.all, 2);
      assert.equal(filtered.counts.PREPARING, 1);
      assert.equal(filtered.counts.PENDING_PAYMENT, 1);
      assert.equal(filtered.counts.SETTLED, 0);
    }

    for (const threshold of [30, 60]) {
      const filtered = listOrders(db, {
        search: '翰禾',
        debtDaysMin: threshold,
        today: '2026-08-21',
      });
      assert.deepEqual(filtered.orders, []);
      assert.equal(filtered.counts.all, 0);
    }

    const statusFiltered = listOrders(db, {
      status: 'PENDING_PAYMENT',
      search: '翰禾',
      debtDaysMin: 15,
      today: '2026-08-21',
    });
    assert.deepEqual(statusFiltered.orders.map((order) => order.customerName), ['翰禾新订单']);
    assert.equal(statusFiltered.counts.PREPARING, 1);
    assert.equal(statusFiltered.counts.PENDING_PAYMENT, 1);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('Excel 同步预览无变化与金额变化，确认后更新并重算状态', async () => {
  const fixturePath = path.join(tempDir, 'sync-order.xlsx');
  await writeFixture(fixturePath);
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrder(db, {
      ...orderInput({
        customerName: '翰禾',
        orderDate: '2026-08-17',
        deliveryDate: '2026-08-20',
        totalBoxes: 7,
        totalAmountFen: 2_053_680,
        excelPath: fixturePath,
        excelFilename: path.basename(fixturePath),
      }),
    });
    recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'PAYMENT',
      amountFen: 2_053_680,
    });
    const noChange = await previewOrderExcelSync(db, {
      orderId: created.order.id,
      profile: PRODUCTION_ORDER_EXCEL_PROFILE,
    });
    assert.equal(noChange.hasChanges, false);

    await writeFixture(fixturePath, {
      customerName: '翰禾更新',
      totalBoxes: 8,
      totalAmountYuan: 22_000,
    });
    const preview = await previewOrderExcelSync(db, {
      orderId: created.order.id,
      profile: PRODUCTION_ORDER_EXCEL_PROFILE,
    });
    assert.equal(preview.hasChanges, true);
    assert.equal(preview.new.customerName, '翰禾更新');
    assert.equal(preview.new.totalBoxes, 8);
    assert.equal(preview.new.totalAmountFen, 2_200_000);

    const unchangedBeforeConfirm = sqlite
      .prepare('SELECT customer_name, total_boxes, total_amount_fen FROM orders WHERE id = ?')
      .get(created.order.id);
    assert.deepEqual(unchangedBeforeConfirm, {
      customer_name: '翰禾',
      total_boxes: 7,
      total_amount_fen: 2_053_680,
    });

    const updated = await confirmOrderExcelSync(db, {
      orderId: created.order.id,
      expectedOld: preview.old,
      profile: PRODUCTION_ORDER_EXCEL_PROFILE,
    });
    assert.equal(updated.customerName, '翰禾更新');
    assert.equal(updated.totalBoxes, 8);
    assert.equal(updated.totalAmountFen, 2_200_000);
    assert.equal(updated.dueAmountFen, 146_320);
    assert.equal(updated.status, 'PENDING_PAYMENT');
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('Excel 同步确认发现预览过期时拒绝写入', async () => {
  const fixturePath = path.join(tempDir, 'stale-sync-order.xlsx');
  await writeFixture(fixturePath);
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrder(db, {
      ...orderInput({
        excelPath: fixturePath,
        excelFilename: path.basename(fixturePath),
      }),
    });
    const preview = await previewOrderExcelSync(db, {
      orderId: created.order.id,
      profile: PRODUCTION_ORDER_EXCEL_PROFILE,
    });
    setOrderStatus(db, { orderId: created.order.id, status: 'PREPARING' });
    await assert.rejects(
      () => confirmOrderExcelSync(db, {
        orderId: created.order.id,
        expectedOld: { ...preview.old, customerName: '已被其他操作修改' },
        profile: PRODUCTION_ORDER_EXCEL_PROFILE,
      }),
      /changed|stale|预览/i
    );
    const unchanged = sqlite
      .prepare('SELECT customer_name, total_boxes, total_amount_fen FROM orders WHERE id = ?')
      .get(created.order.id);
    assert.equal(unchanged.customer_name, '测试客户');
  } finally {
    closeTestDatabase(sqlite);
  }
});
