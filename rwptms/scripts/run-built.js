'use strict';

/**
 * Runs already-built services (dist/) with plain node — no tsc watchers.
 * Much lighter than `start:all` (which spawns 20 `nest start --watch` compilers).
 *
 * Usage:
 *   npm run build
 *   npm run start:built                 # all services
 *   npm run start:built -- gateway auth-svc user-svc   # only these
 */
const path = require('path');
const { spawn } = require('child_process');

const projectRoot = path.resolve(__dirname, '..');
const registerPath = path.join(projectRoot, 'scripts', 'register-paths.js');

const ALL = [
  'gateway', 'auth-svc', 'user-svc', 'project-svc', 'task-svc', 'time-svc',
  'admin-svc', 'agent-svc', 'notif-svc', 'report-svc', 'screenshot-svc',
  'comm-svc', 'notion-svc', 'meeting-svc', 'collab-svc', 'billing-svc',
  'platform-svc', 'support-svc', 'compliance-svc', 'ws-gateway',
];

const requested = process.argv.slice(2);
const services = requested.length ? requested : ALL;
const children = [];

for (const name of services) {
  const entry = path.join(projectRoot, 'dist', 'apps', name, 'src', 'main.js');
  const child = spawn(
    process.execPath,
    ['--max-old-space-size=256', '-r', registerPath, entry],
    { cwd: projectRoot, stdio: 'inherit', env: process.env },
  );
  child.on('exit', (code) =>
    console.log(`[run-built] ${name} exited with code ${code}`),
  );
  children.push(child);
}

const shutdown = () => children.forEach((c) => c.kill('SIGTERM'));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
