import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import ExcelJS from 'exceljs';

import {
  checkExcelFile,
  chooseExcelFile,
  normalizeExcelPath,
  openExcelFile,
  relocateExcelFile,
} from '../src/main/excel-file-service.ts';
import {
  parseAmountFen,
  parseExcelOrderPreview,
  parseOrderDateValue,
} from '../src/main/excel-parser.ts';
import { createResyncPreview } from '../src/main/excel-resync.ts';

let fixtureDirectory;
let fixturePath;
let fixtureXlsmPath;
let changedAmountPath;
let corruptPath;
let missingCustomerPath;
let missingAmountPath;

const fixtureProfile = {
  id: 'test-fixture-order-profile',
  worksheet: { name: 'Order' },
  fields: {
    customerName: { cell: 'B1' },
    orderDate: { cell: 'B2' },
    totalBoxes: { cell: 'B3' },
    totalAmountFen: { cell: 'B4' },
  },
};

async function writeFixture(filePath, values = {}) {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Order');
  worksheet.getCell('B1').value =
    values.customerName === undefined ? '张三' : values.customerName;
  worksheet.getCell('B2').value =
    values.orderDate === undefined ? new Date(2026, 7, 20) : values.orderDate;
  worksheet.getCell('B3').value =
    values.totalBoxes === undefined ? 36 : values.totalBoxes;
  worksheet.getCell('B4').value =
    values.totalAmountFen === undefined
      ? { formula: '10000+10000', result: 20_000 }
      : values.totalAmountFen;
  await workbook.xlsx.writeFile(filePath);
}

before(async () => {
  fixtureDirectory = await mkdtemp(path.join(os.tmpdir(), 'quanto-excel-'));
  fixturePath = path.join(fixtureDirectory, 'order.xlsx');
  fixtureXlsmPath = path.join(fixtureDirectory, 'order.xlsm');
  changedAmountPath = path.join(fixtureDirectory, 'changed-amount.xlsx');
  corruptPath = path.join(fixtureDirectory, 'corrupt.xlsx');
  missingCustomerPath = path.join(fixtureDirectory, 'missing-customer.xlsx');
  missingAmountPath = path.join(fixtureDirectory, 'missing-amount.xlsx');

  await writeFixture(fixturePath);
  await copyFile(fixturePath, fixtureXlsmPath);
  await writeFixture(changedAmountPath, { totalAmountFen: '￥18,500.00' });
  await writeFile(corruptPath, 'not an xlsx zip');
  await writeFixture(missingCustomerPath, { customerName: '' });
  await writeFixture(missingAmountPath, { totalAmountFen: '' });
});

after(async () => {
  await rm(fixtureDirectory, { recursive: true, force: true });
});

test('Windows Excel 路径规范化并识别扩展名', () => {
  const result = normalizeExcelPath('C:\\Orders\\.\\Demo.XLSX');
  assert.equal(result.extension, '.xlsx');
  assert.equal(result.filename, 'Demo.XLSX');
  assert.equal(result.pathKey, 'c:\\orders\\demo.xlsx');
});

test('拒绝相对路径和不支持的 .xls', () => {
  assert.throws(() => normalizeExcelPath('orders/demo.xlsx'), /absolute path/i);
  assert.throws(() => normalizeExcelPath('C:\\Orders\\demo.xls'), /unsupported/i);
});

test('chooseExcelFile 返回选择信息，取消是明确状态', async () => {
  const selected = await chooseExcelFile({
    showOpenDialog: async () => ({
      canceled: false,
      filePaths: ['C:\\Orders\\Demo.XLSX'],
    }),
  });
  assert.equal(selected.status, 'selected');
  assert.equal(selected.extension, '.xlsx');

  const cancelled = await chooseExcelFile({
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  });
  assert.deepEqual(cancelled, { status: 'cancelled' });
});

test('checkExcelFile 返回存在和缺失文件状态', () => {
  const existingPath = 'C:\\Orders\\order.xlsx';
  const fs = {
    existsSync: (value) => value === existingPath,
    statSync: () => ({ size: 1234, mtimeMs: 1700000000000 }),
  };
  assert.deepEqual(checkExcelFile(existingPath, fs), {
    exists: true,
    path: existingPath,
    filename: 'order.xlsx',
    extension: '.xlsx',
    size: 1234,
    lastModified: 1700000000000,
  });
  assert.deepEqual(checkExcelFile('C:\\Orders\\missing.xlsx', fs), {
    exists: false,
    path: 'C:\\Orders\\missing.xlsx',
    filename: 'missing.xlsx',
    extension: '.xlsx',
    size: null,
    lastModified: null,
  });
});

test('openExcelFile 检查存在性并通过 shell 打开原文件', async () => {
  const calls = [];
  const fileSystem = {
    existsSync: () => true,
    statSync: () => ({ size: 1, mtimeMs: 2 }),
  };
  const result = await openExcelFile(
    'C:\\Orders\\order.xlsx',
    {
      openPath: async (filePath) => {
        calls.push(filePath);
        return '';
      },
    },
    fileSystem
  );
  assert.deepEqual(result, { opened: true, path: 'C:\\Orders\\order.xlsx' });
  assert.deepEqual(calls, ['C:\\Orders\\order.xlsx']);
});

test('openExcelFile 对缺失文件和 shell 错误明确失败', async () => {
  await assert.rejects(
    () =>
      openExcelFile(
        'C:\\Orders\\missing.xlsx',
        { openPath: async () => '' },
        { existsSync: () => false, statSync: () => ({ size: 0, mtimeMs: 0 }) }
      ),
    /not found/i
  );
  await assert.rejects(
    () =>
      openExcelFile(
        'C:\\Orders\\order.xlsx',
        { openPath: async () => 'No application is associated' },
        { existsSync: () => true, statSync: () => ({ size: 0, mtimeMs: 0 }) }
      ),
    /open/i
  );
});

test('relocateExcelFile 重新定位并拒绝路径 key 冲突', async () => {
  const result = await relocateExcelFile({
    oldPath: 'C:\\Orders\\missing.xlsx',
    chooseFile: async () => ({
      status: 'selected',
      path: 'C:\\Orders\\Moved.XLSM',
      filename: 'Moved.XLSM',
      extension: '.xlsm',
      pathKey: 'c:\\orders\\moved.xlsm',
    }),
    isPathKeyUsed: async (pathKey) => pathKey === 'c:\\orders\\occupied.xlsm',
    fileSystem: {
      existsSync: (value) => value === 'C:\\Orders\\Moved.XLSM',
      statSync: () => ({ size: 10, mtimeMs: 20 }),
    },
  });
  assert.equal(result.status, 'relocated');
  assert.equal(result.path, 'C:\\Orders\\Moved.XLSM');

  await assert.rejects(
    () =>
      relocateExcelFile({
        oldPath: 'C:\\Orders\\missing.xlsx',
        chooseFile: async () => ({
          status: 'selected',
          path: 'C:\\Orders\\Occupied.XLSM',
          filename: 'Occupied.XLSM',
          extension: '.xlsm',
          pathKey: 'c:\\orders\\occupied.xlsm',
        }),
        isPathKeyUsed: async () => true,
        fileSystem: {
          existsSync: (value) => value === 'C:\\Orders\\Occupied.XLSM',
          statSync: () => ({ size: 10, mtimeMs: 20 }),
        },
      }),
    /conflict/i
  );
});

test('ExcelJS fixture 能解析四个订单字段和公式缓存值', async () => {
  const preview = await parseExcelOrderPreview(fixturePath, fixtureProfile);
  assert.equal(preview.customerName, '张三');
  assert.equal(preview.orderDate, '2026-08-20');
  assert.equal(preview.totalBoxes, 36);
  assert.equal(preview.totalAmountFen, 2_000_000);
  assert.deepEqual(preview.errors, []);
});

test('.xlsm 允许解析，.xls 被明确拒绝', async () => {
  const preview = await parseExcelOrderPreview(fixtureXlsmPath, fixtureProfile);
  assert.deepEqual(preview.errors, []);
  const unsupportedPath = path.join(fixtureDirectory, 'order.xls');
  await copyFile(fixturePath, unsupportedPath);
  const unsupported = await parseExcelOrderPreview(unsupportedPath, fixtureProfile);
  assert.ok(unsupported.errors.some((issue) => issue.code === 'UNSUPPORTED_EXTENSION'));
});

test('没有 TemplateProfile 时不猜测字段位置', async () => {
  const preview = await parseExcelOrderPreview(fixturePath);
  assert.ok(preview.errors.some((issue) => issue.code === 'TEMPLATE_NOT_CONFIGURED'));
  assert.equal(preview.customerName, null);
});

test('金额转换统一为整数分', () => {
  assert.equal(parseAmountFen(20_000), 2_000_000);
  assert.equal(parseAmountFen('20,000'), 2_000_000);
  assert.equal(parseAmountFen('￥20,000.50'), 2_000_050);
});

test('Excel Date 对象按本地自然日转换，不发生 UTC 偏移', () => {
  assert.equal(parseOrderDateValue(new Date(2026, 7, 20)), '2026-08-20');
  assert.equal(parseOrderDateValue(46_254), '2026-08-20');
  assert.equal(parseOrderDateValue('2026/08/21'), '2026-08-21');
});

test('缺少客户或金额返回 validation error，不抛出主进程异常', async () => {
  const missingCustomer = await parseExcelOrderPreview(
    missingCustomerPath,
    fixtureProfile
  );
  assert.ok(
    missingCustomer.errors.some(
      (issue) => issue.code === 'VALIDATION_ERROR' && issue.field === 'customerName'
    )
  );

  const missingAmount = await parseExcelOrderPreview(
    missingAmountPath,
    fixtureProfile
  );
  assert.ok(
    missingAmount.errors.some(
      (issue) => issue.code === 'VALIDATION_ERROR' && issue.field === 'totalAmountFen'
    )
  );
});

test('损坏 Excel 返回可理解错误，不导致异常逸出', async () => {
  const preview = await parseExcelOrderPreview(corruptPath, fixtureProfile);
  assert.ok(preview.errors.some((issue) => issue.code === 'READ_ERROR'));
});

test('resync preview 只返回 old/new 差异，不写回订单', async () => {
  const preview = await createResyncPreview({
    sourcePath: changedAmountPath,
    profile: fixtureProfile,
    currentOrder: {
      customerName: '张三',
      orderDate: '2026-08-20',
      totalBoxes: 36,
      totalAmountFen: 2_000_000,
    },
  });
  assert.equal(preview.hasChanges, true);
  assert.deepEqual(preview.old.totalAmountFen, 2_000_000);
  assert.deepEqual(preview.new.totalAmountFen, 1_850_000);
  assert.deepEqual(preview.changes, [
    { field: 'totalAmountFen', oldValue: 2_000_000, newValue: 1_850_000 },
  ]);
});
