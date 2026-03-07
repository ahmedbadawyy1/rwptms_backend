/**
 * Entry point: register @rwptms/shared path resolution before loading the app.
 * Find project root by walking up until we find dist/libs/shared.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const path = require('path');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require('fs');
let dir = __dirname;
let projectRoot = path.resolve(__dirname, '../../../../');
while (dir !== path.dirname(dir)) {
  if (fs.existsSync(path.join(dir, 'dist', 'libs', 'shared'))) {
    projectRoot = dir;
    break;
  }
  dir = path.dirname(dir);
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
require('tsconfig-paths').register({
  baseUrl: projectRoot,
  paths: {
    '@rwptms/shared': ['dist/libs/shared/src'],
    '@rwptms/shared/*': ['dist/libs/shared/src/*'],
  },
});

// eslint-disable-next-line @typescript-eslint/no-require-imports
require('./app-bootstrap');
