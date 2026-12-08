import { execSync } from 'child_process';

// Fresh schema + demo seed in prisma/test.db before every run (never the dev database).
export default function setup() {
  const env = { ...process.env, DATABASE_URL: 'file:./test.db', NODE_ENV: 'test' };
  execSync('npx prisma db push --force-reset --accept-data-loss --skip-generate', { stdio: 'inherit', env });
  execSync('npx ts-node prisma/seed.ts', { stdio: 'ignore', env });
}
