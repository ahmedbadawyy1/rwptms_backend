'use strict';

/**
 * Node resolves `package.json` "main" relative to the symlink under
 * `node_modules/@rwptms/shared`, so a path like `../../dist/...` becomes
 * `node_modules/dist/...`. Load compiled output from the repo root using
 * this file's real __dirname (always `libs/shared`).
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const candidates = [
  path.join(root, 'dist', 'libs', 'shared', 'index.js'),
  path.join(root, 'dist', 'libs', 'shared', 'src', 'index.js'),
];

function loadFirstExisting() {
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return require(p);
    }
  }
  return null;
}

let loaded = loadFirstExisting();
if (!loaded) {
  const { execSync } = require('child_process');
  console.warn(
    '[@rwptms/shared] Compiled bundle missing — running `nest build shared` once…',
  );
  try {
    execSync('npx nest build shared', { cwd: root, stdio: 'inherit' });
  } catch {
    // fall through to error below
  }
  loaded = loadFirstExisting();
}

if (!loaded) {
  throw new Error(
    '@rwptms/shared is not compiled. From the repo root run: pnpm run build:shared\n' +
      'Expected one of:\n  ' +
      candidates.join('\n  '),
  );
}

module.exports = loaded;
