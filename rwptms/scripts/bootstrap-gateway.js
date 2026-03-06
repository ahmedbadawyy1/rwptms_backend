'use strict';

const path = require('path');
const baseUrl = path.resolve(__dirname, '..');

// Register path mapping so require('@rwptms/shared') resolves to dist/libs/shared/src
require('tsconfig-paths').register({
  baseUrl,
  paths: {
    '@rwptms/shared': [path.join(baseUrl, 'dist/libs/shared/src')],
    '@rwptms/shared/*': [path.join(baseUrl, 'dist/libs/shared/src/*')],
  },
});

require(path.join(baseUrl, 'dist/apps/gateway/src/main.js'));
