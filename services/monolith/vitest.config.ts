import { defineConfig } from 'vitest/config';

// Tests run against a separate SQLite file (prisma/test.db) that is reset before every run,
// so they never touch the development database.
export default defineConfig({
  test: {
    env: {
      DATABASE_URL: 'file:./test.db',
      NODE_ENV: 'test',
      PAYMENT_GATEWAY: 'mock',
    },
    globalSetup: ['./src/tests/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
  },
});
