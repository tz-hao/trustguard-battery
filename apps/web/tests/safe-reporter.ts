import type { Reporter, TestCase, TestResult, FullResult } from '@playwright/test/reporter';
import { writeFileSync } from 'node:fs';
import { basename } from 'node:path';

// Playwright request errors may include authenticated headers. Only emit test coordinates and outcomes.
export default class SafeReporter implements Reporter {
  printsToStdio() { return true; }
  onStdOut() {}
  onStdErr() {}
  onTestEnd(test: TestCase, result: TestResult) {
    for (const item of result.attachments) {
      if (item.name === 'error-context' && item.path && basename(item.path) === 'error-context.md') {
        writeFileSync(item.path, 'Browser error details withheld to protect session credentials.\n');
      }
    }
    const { file, line } = test.location;
    console.log('%s:%d %s', basename(file), line, result.status);
  }
  onError() { console.error('Playwright runner error'); }
  onEnd(result: FullResult) { console.log('Playwright %s', result.status); }
}
