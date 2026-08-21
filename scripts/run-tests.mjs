import path from 'node:path';
import { spawnSync } from 'node:child_process';

const electronBinary = path.join(
  process.cwd(),
  'node_modules',
  'electron',
  'dist',
  process.platform === 'win32' ? 'electron.exe' : 'electron'
);

const result = spawnSync(
  electronBinary,
  ['--experimental-strip-types', '--test', ...process.argv.slice(2)],
  {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: 'inherit',
  }
);

if (result.error) {
  throw result.error;
}

process.exit(result.status ?? 1);

