import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function testAdminPassword() {
  if (process.env.TRUSTGUARD_ADMIN_PASSWORD) return process.env.TRUSTGUARD_ADMIN_PASSWORD;
  const identities = process.env.TRUSTGUARD_IDENTITIES_FILE;
  if (identities) return readFileSync(join(dirname(identities), 'platform-admin.password'), 'utf8').trimEnd();
  return '';
}
