import type { Reporter, TestCase, TestResult, FullResult } from '@playwright/test/reporter';
import { writeFileSync } from 'node:fs';

export default class Progress implements Reporter {
  private completed: { name: string; status: string; duration: number }[] = [];
  private save(status: string) {
    writeFileSync(
      'artifacts/evidence/regression.json',
      JSON.stringify({ status, completed: this.completed }, null, 2) + '\n',
    );
  }
  onTestEnd(test: TestCase, result: TestResult) {
    this.completed.push({ name: test.title, status: result.status, duration: result.duration });
    this.save('running');
  }
  onEnd(result: FullResult) {
    this.save(result.status);
  }
}
