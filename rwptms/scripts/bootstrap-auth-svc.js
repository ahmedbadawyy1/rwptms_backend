'use strict';

const path = require('path');
const baseUrl = path.resolve(__dirname, '..');

require('tsconfig-paths').register({
  baseUrl,
  paths: {
    '@rwptms/shared': [path.join(baseUrl, 'dist/libs/shared/src')],
    '@rwptms/shared/*': [path.join(baseUrl, 'dist/libs/shared/src/*')],
  },
});

// auth-svc dist path may be under dist/apps/auth-svc/ or dist/apps/auth-svc/apps/auth-svc/src
const authMain = path.join(baseUrl, 'dist/apps/auth-svc/src/main.js');
const authMainAlt = path.join(baseUrl, 'dist/apps/auth-svc/apps/auth-svc/src/main.js');
const fs = require('fs');
if (fs.existsSync(authMain)) {
  require(authMain);
} else if (fs.existsSync(authMainAlt)) {
  require(authMainAlt);
} else {
  console.error('Auth service main.js not found. Run: nest build auth-svc');
  process.exit(1);
}
