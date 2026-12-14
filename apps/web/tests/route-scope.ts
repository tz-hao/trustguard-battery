import { expect, type Page } from '@playwright/test';
import { ALL_ROUTES } from '../src/lib/permissions';

// Run independently of the component's permission predicate. A missing link alone
// does not tell us whether a bookmark is still valid for the current session.
export async function checkExcludedRoutes(page: Page, name: string, allowed: string[]) {
  const origin = new URL(page.url()).origin;
  expect(['127.0.0.1', 'localhost']).toContain(new URL(origin).hostname);
  for (const {href} of ALL_ROUTES) {
    if (allowed.includes(href)) continue;
    const result = await page.request.get(origin + href, {maxRedirects:0});
    expect(result.status(), name + ' · ' + href).toBe(403);
  }
}
