import type React from 'react';

export interface TabProps {
  apiBase: string;            // e.g. http://localhost:4000/api
  token: string;
  selectedBranchId: string;   // '' until loaded
  branches: any[];            // [{id, name, timezone, ...}]
  permissions: string[];      // staffProfile.permissions
}

// Shared inline style for <select> elements inside modals (matches App.tsx modal selects).
export const selectStyle: React.CSSProperties = {
  width: '100%',
  height: '44px',
  borderRadius: '12px',
  padding: '0 12px',
  border: 'none',
  backgroundColor: 'var(--bg-base)',
  color: 'var(--text-primary)',
  boxShadow: 'inset var(--shadow-dark)',
  fontSize: '14px',
  outline: 'none'
};

export const labelStyle: React.CSSProperties = {
  fontSize: '13px',
  fontWeight: 600,
  color: 'var(--text-secondary)',
  marginBottom: '8px',
  display: 'block'
};

export const money = (minor: number | null | undefined) => `$${((minor || 0) / 100).toFixed(2)}`;

// YYYY-MM-DD for the browser's local date.
export const localDateString = (d: Date = new Date()) => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export async function readJson(res: Response): Promise<any> {
  try {
    return await res.json();
  } catch {
    return {};
  }
}
