import assert from 'node:assert/strict';
import test from 'node:test';

import { scheduleRestoreRestart } from '../src/main/workspace-restart.ts';

function makeController(calls) {
  return {
    relaunch: () => calls.push('relaunch'),
    exit: (code) => calls.push(`exit:${code}`),
    quit: () => calls.push('quit'),
  };
}

function runImmediately(callback) {
  callback();
}

test('development restore never relaunches Electron and enters safe quit flow', () => {
  const calls = [];
  const result = scheduleRestoreRestart(
    'development',
    makeController(calls),
    runImmediately
  );

  assert.deepEqual(calls, ['quit']);
  assert.equal(result.mode, 'development');
  assert.equal(result.message, '数据恢复成功。开发模式需要重新启动工作台。');
});

test('packaged restore relaunches the current app and exits the old process', () => {
  const calls = [];
  const result = scheduleRestoreRestart(
    'packaged',
    makeController(calls),
    runImmediately
  );

  assert.deepEqual(calls, ['relaunch', 'exit:0']);
  assert.equal(result.mode, 'packaged');
  assert.equal(result.message, '数据恢复成功，工作台正在重新启动……');
});
