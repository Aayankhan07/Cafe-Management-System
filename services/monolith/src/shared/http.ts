import { Response } from 'express';

// Typed error that route handlers can throw; sendError turns it into the standard envelope.
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export function sendError(res: Response, err: unknown, fallbackMessage = 'Unexpected server error.') {
  if (err instanceof ApiError) {
    return res.status(err.status).json({
      error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) },
    });
  }
  // Prisma "record not found" on update/delete
  if ((err as any)?.code === 'P2025') {
    return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Record not found.' } });
  }
  console.error(fallbackMessage, err);
  return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: fallbackMessage } });
}

export const bad = (code: string, message: string, details?: unknown) => new ApiError(400, code, message, details);
export const unprocessable = (code: string, message: string, details?: unknown) => new ApiError(422, code, message, details);
export const conflict = (code: string, message: string, details?: unknown) => new ApiError(409, code, message, details);
export const notFound = (code: string, message: string) => new ApiError(404, code, message);
export const forbidden = (message: string) => new ApiError(403, 'FORBIDDEN', message);

// ---- Input validation helpers ----

export function requireString(value: unknown, field: string, opts: { max?: number; min?: number } = {}): string {
  if (typeof value !== 'string' || value.trim().length < (opts.min ?? 1)) {
    throw bad('VALIDATION_ERROR', `${field} is required.`);
  }
  const v = value.trim();
  if (opts.max && v.length > opts.max) throw bad('VALIDATION_ERROR', `${field} must be at most ${opts.max} characters.`);
  return v;
}

export function optionalString(value: unknown, field: string, opts: { max?: number } = {}): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return requireString(value, field, opts);
}

export function requireInt(value: unknown, field: string, opts: { min?: number; max?: number } = {}): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isInteger(n)) throw bad('VALIDATION_ERROR', `${field} must be a whole number.`);
  if (opts.min !== undefined && n < opts.min) throw bad('VALIDATION_ERROR', `${field} must be at least ${opts.min}.`);
  if (opts.max !== undefined && n > opts.max) throw bad('VALIDATION_ERROR', `${field} must be at most ${opts.max}.`);
  return n;
}

export function requireNumber(value: unknown, field: string, opts: { min?: number; max?: number; positive?: boolean } = {}): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw bad('VALIDATION_ERROR', `${field} must be a number.`);
  if (opts.positive && n <= 0) throw bad('VALIDATION_ERROR', `${field} must be greater than zero.`);
  if (opts.min !== undefined && n < opts.min) throw bad('VALIDATION_ERROR', `${field} must be at least ${opts.min}.`);
  if (opts.max !== undefined && n > opts.max) throw bad('VALIDATION_ERROR', `${field} must be at most ${opts.max}.`);
  return n;
}

export function requireEnum<T extends string>(value: unknown, field: string, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw bad('VALIDATION_ERROR', `${field} must be one of: ${allowed.join(', ')}.`);
  }
  return value as T;
}

export function clampLimit(value: unknown, def: number, max = 100): number {
  const n = parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n) || n <= 0) return def;
  return Math.min(n, max);
}
