import 'server-only';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { OrganizationMSP, PublicIdentity } from '../types';
import { workspaceRoster } from '../permissions';
import { getRuntimeDir, listPublicIdentities } from './api-client';

const reviewerSettings: Record<OrganizationMSP, string> = {
  CellOrgMSP: 'TRUSTGUARD_CELL_AUDITOR_PASSWORD',
  PackOrgMSP: 'TRUSTGUARD_PACK_AUDITOR_PASSWORD',
  LabOrgMSP: 'TRUSTGUARD_LAB_AUDITOR_PASSWORD',
  RecycleOrgMSP: 'TRUSTGUARD_RECYCLE_AUDITOR_PASSWORD',
};

function adminPassword(): string | undefined {
  if (process.env.TRUSTGUARD_ADMIN_PASSWORD) return process.env.TRUSTGUARD_ADMIN_PASSWORD;
  try {
    return readFileSync(/*turbopackIgnore: true*/ path.join(getRuntimeDir(), 'platform-admin.password'), 'utf8').trimEnd();
  } catch { return undefined; }
}

function reviewerPassword(org: OrganizationMSP) {
  const setting = reviewerSettings[org];
  const value = process.env[setting];
  if (!value?.trim() || value.length > 1024 || value === adminPassword()) return undefined;
  // Disabling both colliding logins avoids silently granting a second organization's certificate.
  if (Object.values(reviewerSettings).some(key => key !== setting && process.env[key] === value)) return undefined;
  return value;
}

export function reviewerEnabled(org: OrganizationMSP) {
  return Boolean(reviewerPassword(org));
}

export function administratorOrganizations(): OrganizationMSP[] {
  const admin = adminPassword();
  if (!admin?.trim() || admin.length > 1024) return [];
  return workspaceRoster(listPublicIdentities(), 'management').map(identity=>identity.mspId);
}

export function reviewerOrganizations(): OrganizationMSP[] {
  if (!Object.values(reviewerSettings).some(key => process.env[key])) return [];
  return workspaceRoster(listPublicIdentities(), 'management', undefined, 'auditor')
    .filter(i => reviewerEnabled(i.mspId)).map(i => i.mspId);
}

export function verifyManagementLogin(actor: PublicIdentity, supplied: unknown) {
  const expected = actor.role === 'auditor' ? reviewerPassword(actor.mspId)
    : actor.role === 'admin' ? adminPassword() : undefined;
  if (!expected) return 'disabled';
  const digest = (value: string) => createHash('sha256').update(value).digest();
  if (typeof supplied !== 'string' || supplied.length > 1024 ||
      !timingSafeEqual(digest(supplied), digest(expected))) return 'invalid';
  return 'ok';
}
