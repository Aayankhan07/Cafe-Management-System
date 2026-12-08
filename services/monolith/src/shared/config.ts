import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

const isProduction = process.env.NODE_ENV === 'production';

// In development, secrets that are not provided through the environment are generated
// once and kept in a git-ignored file so tokens and PIN lookups survive restarts.
const devSecretsFile = path.resolve(process.cwd(), '.dev-secrets.json');
let devSecrets: Record<string, string> | null = null;

function loadDevSecrets(): Record<string, string> {
  if (devSecrets) return devSecrets;
  try {
    devSecrets = JSON.parse(fs.readFileSync(devSecretsFile, 'utf8'));
  } catch {
    devSecrets = {};
  }
  return devSecrets!;
}

function secret(name: string): string {
  const fromEnv = process.env[name];
  if (fromEnv) return fromEnv;
  if (isProduction) {
    throw new Error(`Missing required environment variable ${name}. Refusing to start in production without it.`);
  }
  const store = loadDevSecrets();
  if (!store[name]) {
    store[name] = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(devSecretsFile, JSON.stringify(store, null, 2));
  }
  return store[name];
}

export const config = {
  isProduction,
  jwtSecret: secret('JWT_SECRET'),
  pinPepper: secret('PIN_PEPPER'),
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:3000,http://localhost:3001,http://localhost:3002')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  paymentGateway: process.env.PAYMENT_GATEWAY || (isProduction ? 'none' : 'mock'),
  tokenTtlMs: 12 * 3600 * 1000,
};
