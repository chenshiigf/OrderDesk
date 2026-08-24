import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = process.cwd();
const packageJson = JSON.parse(
  fs.readFileSync(path.join(root, 'package.json'), 'utf8')
);
const appIpcSource = fs.readFileSync(
  path.join(root, 'src/main/app-ipc.ts'),
  'utf8'
);
const preloadSource = fs.readFileSync(
  path.join(root, 'src/preload/preload.ts'),
  'utf8'
);
const settingsSource = fs.readFileSync(
  path.join(root, 'src/renderer/pages/workspace-settings.tsx'),
  'utf8'
);

test('application version comes from package metadata through Electron app.getVersion', () => {
  assert.equal(packageJson.version, '1.2.0');
  assert.match(appIpcSource, /app\.getVersion\(\)/);
  assert.match(preloadSource, /AppIpcChannel\.GetVersion/);
  assert.match(settingsSource, /window\.appApi\.getVersion\(\)/);
  assert.doesNotMatch(settingsSource, /V1\.2\.0/);
});
