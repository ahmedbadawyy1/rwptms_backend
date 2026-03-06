/**
 * Entry point: register @rwptms/shared path resolution before loading the app.
 * Required so Node can resolve the shared lib from dist when running the compiled JS.
 * Uses process.cwd() so it works from any dist folder structure when run from project root.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
require('tsconfig-paths').register({
  baseUrl: process.cwd(),
  paths: {
    '@rwptms/shared': ['dist/libs/shared/src'],
    '@rwptms/shared/*': ['dist/libs/shared/src/*'],
  },
});

// eslint-disable-next-line @typescript-eslint/no-require-imports
require('./app-bootstrap');
