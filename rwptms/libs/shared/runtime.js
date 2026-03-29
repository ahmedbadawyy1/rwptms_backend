'use strict';

/**
 * Node resolves `package.json` "main" relative to the symlink under
 * `node_modules/@rwptms/shared`, so a path like `../../dist/...` becomes
 * `node_modules/dist/...`. Load compiled output from the repo root using
 * this file's real __dirname (always `libs/shared`).
 */
const path = require('path');
module.exports = require(
  path.join(__dirname, '..', '..', 'dist', 'libs', 'shared', 'index.js'),
);
