import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';

import {
  createOrder,
  deleteOrder,
  deleteOrderTransaction,
  getOrderSnapshot,
  recordOrderTransaction,
  setOrderStatus,
  updateOrderDetails,
  updateOrderTotalAmount,
} from '../src/main/order-core.ts';
import {
  calculateOrderBalance,
  daysBetweenLocalDates,
  normalizeWindowsPathKey,
} from '../src/shared/order.ts';

const migrationsFolder = path.join(process.cwd(), 'drizzle');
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
    excelPath: `C:\\Orders\\order-${orderSequence}.xlsx`,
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

test('纯金额计算：无流水时欠款等于订单总额', () => {
  assert.deepEqual(calculateOrderBalance(2_000_000, []), {
    paidFen: 0,
    deductionsFen: 0,
    receivableFen: 2_000_000,
    dueFen: 2_000_000,
  });
});

test('订单收款 5000 元后欠款为 15000 元', () => {
  assert.equal(
    calculateOrderBalance(2_000_000, [
      { type: 'PAYMENT', amountFen: 500_000 },
    ]).dueFen,
    1_500_000
  );
});

test('订单收款并扣款后的欠款正确计算', () => {
  const balance = calculateOrderBalance(2_000_000, [
    { type: 'PAYMENT', amountFen: 500_000 },
    { type: 'DEDUCTION', amountFen: 100_000 },
  ]);
  assert.equal(balance.receivableFen, 1_900_000);
  assert.equal(balance.dueFen, 1_400_000);
});

test('扣款或收款覆盖应收时自动结清且欠款不为负数', () => {
  assert.equal(
    calculateOrderBalance(2_000_000, [
      { type: 'DEDUCTION', amountFen: 2_000_000 },
    ]).dueFen,
    0
  );
  assert.equal(
    calculateOrderBalance(2_000_000, [
      { type: 'PAYMENT', amountFen: 2_100_000 },
    ]).dueFen,
    0
  );
});

test('创建订单写入默认状态和第一条状态历史', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrder(db, orderInput());
    assert.equal(created.order.status, 'PENDING_CONFIRMATION');
    assert.deepEqual(historyRows(sqlite, created.order.id), [
      { from_status: null, to_status: 'PENDING_CONFIRMATION' },
    ]);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('记录收款和扣款后返回正确余额', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrder(db, orderInput());
    const paid = recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'PAYMENT',
      amountFen: 500_000,
    });
    assert.equal(paid.balance.dueFen, 1_500_000);

    const adjusted = recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'DEDUCTION',
      amountFen: 100_000,
    });
    assert.equal(adjusted.balance.dueFen, 1_400_000);
    assert.equal(adjusted.order.status, 'PENDING_CONFIRMATION');
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('收款或扣款结清时自动设置 SETTLED', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const deductionOrder = createOrder(db, orderInput({ deliveryDate: '2026-08-10' }));
    const settledByDeduction = recordOrderTransaction(db, {
      orderId: deductionOrder.order.id,
      type: 'DEDUCTION',
      amountFen: 2_000_000,
    });
    assert.equal(settledByDeduction.order.status, 'SETTLED');

    const paymentOrder = createOrder(db, orderInput({ deliveryDate: '2026-08-10' }));
    const settledByPayment = recordOrderTransaction(db, {
      orderId: paymentOrder.order.id,
      type: 'PAYMENT',
      amountFen: 2_000_000,
    });
    assert.equal(settledByPayment.order.status, 'SETTLED');
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('删除 SETTLED 订单的收款后自动恢复 PENDING_PAYMENT', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrder(
      db,
      orderInput({ deliveryDate: '2026-08-10' })
    );
    const settled = recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'PAYMENT',
      amountFen: 2_000_000,
    });
    assert.equal(settled.order.status, 'SETTLED');

    const restored = deleteOrderTransaction(db, settled.transactions[0].id);
    assert.equal(restored.order.status, 'PENDING_PAYMENT');
    assert.equal(restored.order.deliveryDate, '2026-08-10');
    assert.equal(restored.balance.dueFen, 2_000_000);
    assert.deepEqual(historyRows(sqlite, created.order.id).map((row) => row.to_status), [
      'PENDING_CONFIRMATION',
      'SETTLED',
      'PENDING_PAYMENT',
    ]);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('总金额变化重新产生欠款时自动恢复 PENDING_PAYMENT', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrder(db, orderInput({ deliveryDate: '2026-08-10' }));
    recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'PAYMENT',
      amountFen: 2_000_000,
    });
    const updated = updateOrderTotalAmount(db, {
      orderId: created.order.id,
      totalAmountFen: 2_500_000,
    });
    assert.equal(updated.order.status, 'PENDING_PAYMENT');
    assert.equal(updated.balance.dueFen, 500_000);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('编辑订单只更新四个索引字段，不修改流水、状态或历史', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrder(
      db,
      orderInput({ deliveryDate: '2026-08-10', note: '保留备注' })
    );
    setOrderStatus(db, {
      orderId: created.order.id,
      status: 'PENDING_PAYMENT',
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
    const beforeHistory = historyRows(sqlite, created.order.id);
    const beforeTransactions = sqlite
      .prepare(
        'SELECT id, order_id, type, amount_fen, note FROM order_transactions WHERE order_id = ? ORDER BY id'
      )
      .all(created.order.id);

    const updated = updateOrderDetails(db, {
      orderId: created.order.id,
      customerName: '  修改后的客户  ',
      orderDate: '2026-08-22',
      totalBoxes: 18,
      totalAmountFen: 2_500_000,
    });

    assert.equal(updated.order.customerName, '修改后的客户');
    assert.equal(updated.order.orderDate, '2026-08-22');
    assert.equal(updated.order.totalBoxes, 18);
    assert.equal(updated.order.totalAmountFen, 2_500_000);
    assert.equal(updated.order.status, 'PENDING_PAYMENT');
    assert.equal(updated.order.deliveryDate, '2026-08-10');
    assert.equal(updated.order.note, '保留备注');
    assert.deepEqual(updated.balance, {
      paidFen: 500_000,
      deductionsFen: 100_000,
      receivableFen: 2_400_000,
      dueFen: 1_900_000,
    });
    assert.deepEqual(historyRows(sqlite, created.order.id), beforeHistory);
    assert.deepEqual(
      sqlite
        .prepare(
          'SELECT id, order_id, type, amount_fen, note FROM order_transactions WHERE order_id = ? ORDER BY id'
        )
        .all(created.order.id),
      beforeTransactions
    );
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('编辑订单沿用四字段校验，拒绝非法日期、箱数和金额', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrder(db, orderInput());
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
    assert.equal(getOrderSnapshot(db, created.order.id).order.customerName, '测试客户');
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('进入 PENDING_PAYMENT 必须提供 delivery_date，且由调用方传入', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrder(db, orderInput());
    assert.throws(
      () =>
        setOrderStatus(db, {
          orderId: created.order.id,
          status: 'PENDING_PAYMENT',
        }),
      /delivery_date/i
    );
    const changed = setOrderStatus(db, {
      orderId: created.order.id,
      status: 'PENDING_PAYMENT',
      deliveryDate: '2026-08-20',
    });
    assert.equal(changed.order.deliveryDate, '2026-08-20');
    assert.equal(changed.order.status, 'PENDING_PAYMENT');
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('订单退回前置状态不删除资金流水，重新待收款时恢复原余额', () => {
  for (const status of ['PENDING_DELIVERY', 'PREPARING', 'PENDING_CONFIRMATION']) {
    const { db, sqlite } = openTestDatabase();
    try {
      const created = createOrder(
        db,
        orderInput({ deliveryDate: '2026-08-10' })
      );
      setOrderStatus(db, {
        orderId: created.order.id,
        status: 'PENDING_PAYMENT',
      });
      const withPayment = recordOrderTransaction(db, {
        orderId: created.order.id,
        type: 'PAYMENT',
        amountFen: 500_000,
      });
      const beforeRollback = recordOrderTransaction(db, {
        orderId: created.order.id,
        type: 'DEDUCTION',
        amountFen: 100_000,
      });
      const transactionSnapshot = beforeRollback.transactions.map((transaction) => ({
        id: transaction.id,
        orderId: transaction.orderId,
        type: transaction.type,
        amountFen: transaction.amountFen,
        note: transaction.note,
      }));

      assert.equal(withPayment.order.status, 'PENDING_PAYMENT');
      assert.equal(beforeRollback.balance.paidFen, 500_000);
      assert.equal(beforeRollback.balance.deductionsFen, 100_000);
      assert.equal(beforeRollback.balance.dueFen, 1_400_000);

      const rolledBack = setOrderStatus(db, {
        orderId: created.order.id,
        status,
      });
      assert.equal(rolledBack.order.status, status);
      assert.equal(rolledBack.order.deliveryDate, '2026-08-10');
      assert.deepEqual(rolledBack.transactions.map((transaction) => ({
        id: transaction.id,
        orderId: transaction.orderId,
        type: transaction.type,
        amountFen: transaction.amountFen,
        note: transaction.note,
      })), transactionSnapshot);
      assert.deepEqual(rolledBack.balance, {
        paidFen: 500_000,
        deductionsFen: 100_000,
        receivableFen: 1_900_000,
        dueFen: 1_400_000,
      });
      assert.equal(
        sqlite
          .prepare('SELECT COUNT(*) AS count FROM order_transactions WHERE order_id = ?')
          .get(created.order.id).count,
        2
      );

      const reentered = setOrderStatus(db, {
        orderId: created.order.id,
        status: 'PENDING_PAYMENT',
      });
      assert.equal(reentered.order.status, 'PENDING_PAYMENT');
      assert.equal(reentered.order.deliveryDate, '2026-08-10');
      assert.equal(reentered.balance.paidFen, 500_000);
      assert.equal(reentered.balance.dueFen, 1_400_000);
      assert.equal(reentered.transactions.length, 2);
    } finally {
      closeTestDatabase(sqlite);
    }
  }
});

test('同一路径规范化后不能重复创建订单', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    createOrder(db, orderInput({ excelPath: 'C:\\Orders\\Same.xlsx' }));
    assert.equal(
      normalizeWindowsPathKey('c:/orders/./same.xlsx'),
      'c:\\orders\\same.xlsx'
    );
    assert.throws(
      () =>
        createOrder(
          db,
          orderInput({ excelPath: 'c:/orders/./same.xlsx' })
        ),
      /excel path/i
    );
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('Excel 路径必须保存为绝对路径', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    assert.throws(
      () => createOrder(db, orderInput({ excelPath: 'orders/relative.xlsx' })),
      /absolute path/i
    );
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('PAYMENT 和 DEDUCTION 金额必须为正整数分', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrder(db, orderInput());
    for (const type of ['PAYMENT', 'DEDUCTION']) {
      for (const amountFen of [0, -1]) {
        assert.throws(
          () =>
            recordOrderTransaction(db, {
              orderId: created.order.id,
              type,
              amountFen,
            }),
          /amount_fen/i
        );
      }
    }
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('自然日计算不依赖毫秒差，2026-08-01 到 2026-08-21 为 20 天', () => {
  assert.equal(daysBetweenLocalDates('2026-08-01', '2026-08-21'), 20);
  assert.equal(daysBetweenLocalDates('2026-08-21', '2026-08-01'), -20);
});

test('状态变化写 history，同状态重复设置不新增 history', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrder(db, orderInput());
    setOrderStatus(db, {
      orderId: created.order.id,
      status: 'PREPARING',
    });
    setOrderStatus(db, {
      orderId: created.order.id,
      status: 'PREPARING',
    });
    assert.deepEqual(historyRows(sqlite, created.order.id), [
      { from_status: null, to_status: 'PENDING_CONFIRMATION' },
      { from_status: 'PENDING_CONFIRMATION', to_status: 'PREPARING' },
    ]);
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('删除订单时流水和状态历史级联删除，foreign_keys 实际开启', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    assert.equal(sqlite.pragma('foreign_keys', { simple: true }), 1);
    const created = createOrder(db, orderInput());
    const other = createOrder(db, orderInput({ customerName: '其它订单' }));
    recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'PAYMENT',
      amountFen: 1,
    });
    recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'DEDUCTION',
      amountFen: 2,
    });
    assert.equal(
      sqlite
        .prepare('SELECT COUNT(*) AS count FROM order_status_history WHERE order_id = ?')
        .get(created.order.id).count,
      1
    );
    deleteOrder(db, created.order.id);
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
    assert.equal(
      sqlite.prepare('SELECT COUNT(*) AS count FROM orders WHERE id = ?').get(other.order.id).count,
      1
    );
    assert.equal(
      sqlite
        .prepare('SELECT COUNT(*) AS count FROM order_status_history WHERE order_id = ?')
        .get(other.order.id).count,
      1
    );
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('删除订单级联失败时保持订单、流水和状态历史不变', () => {
  const { db, sqlite } = openTestDatabase();
  try {
    const created = createOrder(db, orderInput());
    recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'PAYMENT',
      amountFen: 1,
    });
    recordOrderTransaction(db, {
      orderId: created.order.id,
      type: 'DEDUCTION',
      amountFen: 2,
    });
    sqlite.exec(`
      CREATE TRIGGER fail_order_transaction_delete
      BEFORE DELETE ON order_transactions
      BEGIN
        SELECT RAISE(ABORT, 'simulated order deletion failure');
      END;
    `);

    assert.throws(
      () => deleteOrder(db, created.order.id),
      /simulated order deletion failure/
    );
    assert.equal(
      sqlite.prepare('SELECT COUNT(*) AS count FROM orders WHERE id = ?').get(created.order.id).count,
      1
    );
    assert.equal(
      sqlite
        .prepare('SELECT COUNT(*) AS count FROM order_transactions WHERE order_id = ?')
        .get(created.order.id).count,
      2
    );
    assert.equal(
      sqlite
        .prepare('SELECT COUNT(*) AS count FROM order_status_history WHERE order_id = ?')
        .get(created.order.id).count,
      1
    );
  } finally {
    closeTestDatabase(sqlite);
  }
});

test('迁移新增三张 Order 表且保留旧 Invoice 表', () => {
  const { sqlite } = openTestDatabase();
  try {
    const tables = sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('orders', 'order_transactions', 'order_status_history', 'invoices') ORDER BY name"
      )
      .all()
      .map((row) => row.name);
    assert.deepEqual(tables, [
      'invoices',
      'order_status_history',
      'order_transactions',
      'orders',
    ]);
  } finally {
    closeTestDatabase(sqlite);
  }
});
