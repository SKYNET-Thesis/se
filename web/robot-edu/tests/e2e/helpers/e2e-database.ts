import { execFileSync } from 'node:child_process';

/**
 * The database of the stack under test. There is deliberately no default: a spec that falls back to a well-known
 * container or port can read or change whichever other environment happens to be listening there.
 */
export function e2eDatabaseUrl(): string {
  const url = process.env.VISTA_E2E_ADMIN_DATABASE_URL;
  if (!url) throw new Error('VISTA_E2E_ADMIN_DATABASE_URL is required (the database of the stack under test)');
  return url;
}

export const psql = (sql: string) => execFileSync('psql', [e2eDatabaseUrl(), '-Atqc', sql], { encoding: 'utf8' }).trim();
