'use strict';

/**
 * Legacy fallback: symlink node_modules/@rwptms/shared -> dist/libs/shared
 * when the workspace package is not used (e.g. plain npm without workspace link).
 *
 * Prefer: libs/shared/package.json + "dependencies": { "@rwptms/shared": "workspace:*" }
 * so pnpm/npm links the package; `main` points at dist/libs/shared/index.js after `nest build shared`.
 */
const fs = require('fs');
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');
const target = path.join(projectRoot, 'dist', 'libs', 'shared');
const linkPath = path.join(projectRoot, 'node_modules', '@rwptms', 'shared');

const workspacePkg = path.join(linkPath, 'package.json');
if (fs.existsSync(workspacePkg)) {
  try {
    const name = JSON.parse(fs.readFileSync(workspacePkg, 'utf8')).name;
    if (name === '@rwptms/shared') {
      console.log(
        '[link-shared] workspace @rwptms/shared is linked; skipping symlink',
      );
      return;
    }
  } catch {
    /* fall through */
  }
}

if (!fs.existsSync(target)) {
  console.warn(
    '[link-shared] dist/libs/shared not found — run `pnpm run build:shared` or `nest build shared`',
  );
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
console.log('[link-shared] @rwptms/shared -> dist/libs/shared');
