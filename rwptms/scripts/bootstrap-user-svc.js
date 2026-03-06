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

require(path.join(baseUrl, 'dist/apps/user-svc/src/main.js'));
