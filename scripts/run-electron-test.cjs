'use strict';
const { spawnSync } = require('child_process');
const electronPath = require('electron');

const testFile = process.argv[2];
if (!testFile) {
  console.error('Usage: node scripts/run-electron-test.cjs <test-file>');
  process.exit(1);
}
const result = spawnSync(electronPath, [testFile], {
  stdio: 'inherit',
  env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' })
});
process.exit(result.status == null ? 1 : result.status);
