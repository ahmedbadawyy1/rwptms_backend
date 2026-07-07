#!/usr/bin/env tsx
/**
 * Bootstrap CLI — creates the first platform operator account.
 *
 * Usage:
 *   PLATFORM_DB_URL=postgresql://... pnpm tsx scripts/create-platform-operator.ts \
 *     --email admin@taskio.digital \
 *     --firstName Jane \
 *     --lastName Doe \
 *     --role platform_admin
 *
 * You will be prompted for a password interactively.
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as bcrypt from 'bcrypt';
import * as readline from 'readline';
import * as dotenv from 'dotenv';

dotenv.config();

// Inline entity definitions to avoid importing the full NestJS module graph
import { PlatformOperator, PlatformOperatorRole, PlatformOperatorStatus } from '../apps/platform-svc/src/entities';
import { PlatformRefreshToken } from '../apps/platform-svc/src/entities/platform-refresh-token.entity';

function parseArgs(): Record<string, string> {
  const args = process.argv.slice(2);
  const result: Record<string, string> = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i]?.replace(/^--/, '');
    if (key) result[key] = args[i + 1] ?? '';
  }
  return result;
}

function promptPassword(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    process.stdout.write(prompt);
    process.stdin.setRawMode?.(true);
    let password = '';
    process.stdin.on('data', (ch: Buffer) => {
      const char = ch.toString();
      if (char === '\n' || char === '\r' || char === '\u0004') {
        process.stdin.setRawMode?.(false);
        process.stdout.write('\n');
        rl.close();
        resolve(password);
      } else if (char === '\u0008' || char === '\u007F') {
        password = password.slice(0, -1);
      } else {
        password += char;
        process.stdout.write('*');
      }
    });
  });
}

async function main() {
  const args = parseArgs();

  const email = args['email'];
  const firstName = args['firstName'];
  const lastName = args['lastName'];
  const roleArg = args['role'] ?? 'platform_admin';
  const passwordArg = args['password'];

  if (!email || !firstName || !lastName) {
    console.error('Usage: tsx scripts/create-platform-operator.ts --email <email> --firstName <name> --lastName <name> [--role platform_admin|platform_support] [--password <password>]');
    process.exit(1);
  }

  const role = Object.values(PlatformOperatorRole).includes(roleArg as PlatformOperatorRole)
    ? (roleArg as PlatformOperatorRole)
    : PlatformOperatorRole.PLATFORM_ADMIN;

  const password = passwordArg ?? await promptPassword('Password: ');
  if (password.length < 12) {
    console.error('Password must be at least 12 characters.');
    process.exit(1);
  }

  const ds = new DataSource({
    type: 'postgres',
    url:
      process.env.PLATFORM_DB_URL ??
      'postgresql://rwptms:rwptms_secret@localhost:5456/rwptms_platform',
    entities: [PlatformOperator, PlatformRefreshToken],
    synchronize: false,
  });

  await ds.initialize();

  const repo = ds.getRepository(PlatformOperator);
  const existing = await repo.findOne({ where: { email: email.toLowerCase() } });
  if (existing) {
    console.error(`Operator with email ${email} already exists.`);
    await ds.destroy();
    process.exit(1);
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const op = repo.create({
    email: email.toLowerCase().trim(),
    passwordHash,
    firstName: firstName.trim(),
    lastName: lastName.trim(),
    role,
    status: PlatformOperatorStatus.ACTIVE,
  });
  await repo.save(op);

  console.log(`\nCreated platform operator:`);
  console.log(`  ID:    ${op.id}`);
  console.log(`  Email: ${op.email}`);
  console.log(`  Role:  ${op.role}`);

  await ds.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
