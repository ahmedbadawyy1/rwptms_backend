'use strict';

/**
 * Creates node_modules/@rwptms/shared symlink to dist/libs/shared/src
 * so require('@rwptms/shared') resolves without runtime path registration.
 */
const fs = require('fs');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');
const target = path.join(projectRoot, 'dist', 'libs', 'shared', 'src');
const linkPath = path.join(projectRoot, 'node_modules', '@rwptms', 'shared');

if (!fs.existsSync(target)) {
  console.warn('[link-shared] dist/libs/shared/src not found, run "npm run build" first');
  process.exitCode = 0;
  return;
}

const dir = path.dirname(linkPath);
if (!fs.existsSync(dir)) {
  fs.mkdirSync(dir, { recursive: true });
}

if (fs.existsSync(linkPath)) {
  const stat = fs.lstatSync(linkPath);
  if (stat.isSymbolicLink()) {
    const current = fs.readlinkSync(linkPath);
    const resolved = path.resolve(path.dirname(linkPath), current);
    if (resolved === path.resolve(target)) {
      return;
    }
  }
  fs.rmSync(linkPath, { recursive: true, force: true });
}

fs.symlinkSync(target, linkPath, 'dir');
console.log('[link-shared] @rwptms/shared -> dist/libs/shared/src');
