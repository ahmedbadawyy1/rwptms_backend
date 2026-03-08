'use strict';

/**
 * Registers @rwptms/shared path alias so Node can resolve it when running compiled apps.
 * Use with NODE_OPTIONS="-r ./scripts/register-paths.js" (run from repo root).
 */
const path = require('path');

const projectRoot = path.resolve(__dirname, '..');

require('tsconfig-paths').register({
  baseUrl: projectRoot,
  paths: {
    '@rwptms/shared': [path.join(projectRoot, 'dist/libs/shared/src')],
    '@rwptms/shared/*': [path.join(projectRoot, 'dist/libs/shared/src/*')],
  },
});
