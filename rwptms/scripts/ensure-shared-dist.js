'use strict';

/**
 * After clone or `rm -rf dist`, compiled @rwptms/shared is missing and every
 * service fails at runtime (libs/shared/runtime.js → dist/libs/shared/index.js).
 * Run automatically from postinstall only when the artifact is absent.
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const root = path.join(__dirname, '..');
const flat = path.join(root, 'dist', 'libs', 'shared', 'index.js');
const nested = path.join(root, 'dist', 'libs', 'shared', 'src', 'index.js');

if (fs.existsSync(flat) || fs.existsSync(nested)) {
  process.exit(0);
}

console.warn(
  '[rwptms] dist/libs/shared not found — building @rwptms/shared (nest build shared)...',
);
execSync('npx nest build shared', { cwd: root, stdio: 'inherit' });
