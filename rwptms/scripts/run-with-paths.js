'use strict';

const path = require('path');
const { spawn } = require('child_process');

const projectRoot = path.resolve(__dirname, '..');
const registerPath = path.join(projectRoot, 'scripts', 'register-paths.js');
const nodeOpts = `-r ${registerPath}`;

// Ensure @rwptms/shared symlink exists (run link-shared if dist exists)
try {
  require('./link-shared.js');
} catch (_) {}

const commands = [
  'npm run start:dev',
  'npx nest start auth-svc --watch',
  'npx nest start user-svc --watch',
  'npx nest start project-svc --watch',
  'npx nest start task-svc --watch',
  'npx nest start time-svc --watch',
  'npx nest start admin-svc --watch',
  'npx nest start agent-svc --watch',
  'npx nest start notif-svc --watch',
  'npx nest start report-svc --watch',
  'npx nest start screenshot-svc --watch',
  'npx nest start comm-svc --watch',
  'npx nest start notion-svc --watch',
  'npx nest start meeting-svc --watch',
  'npx nest start collab-svc --watch',
  'npx nest start billing-svc --watch',
  'npx nest start platform-svc --watch',
  'npx nest start support-svc --watch',
  'npx nest start compliance-svc --watch',
  'npx nest start ws-gateway --watch',
];
const quoted = commands.map((c) => `"${c.replace(/"/g, '\\"')}"`).join(' ');
const cli = `npx concurrently -n gateway,auth,user,project,task,time,admin,agent,notif,report,screenshot,comm,notion,meeting,collab,billing,platform,support,compliance,ws -c blue,green,yellow,magenta,cyan,red,gray,white,yellow,green,blue,cyan,magenta,white,white,white,green,red,yellow,cyan ${quoted}`;

const env = { ...process.env, NODE_OPTIONS: nodeOpts };
const child = spawn(cli, {
  stdio: 'inherit',
  shell: true,
  cwd: projectRoot,
  env,
});

child.on('exit', (code) => process.exit(code ?? 0));
