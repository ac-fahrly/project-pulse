import { BaseSequencer, type TestSpecification } from 'vitest/node';
import { defineConfig } from 'vitest/config';

/**
 * Testdateien teilen sich die Demo-Daten in pulse_test (einmal je Lauf neu aufgesetzt) und verändern sie teils
 * (z. B. projects pausiert 2026-004, masterdata legt Teams an). Daher feste Reihenfolge statt „fehlgeschlagene/langsame
 * zuerst“; neue Dateien laufen danach alphabetisch.
 */
const ORDER = ['controlling', 'billing', 'time', 'targets', 'projects', 'masterdata', 'fees', 'fee-catalog', 'offers', 'subcontracts', 'api', 'billing-3b', 'addresses', 'reports', 'travel', 'closing', 'taskplan', 'modules', 'setup'];
const rank = (f: TestSpecification) => {
  const name = /([^/\\]+)\.test\.ts$/.exec(f.moduleId)?.[1] ?? '';
  const i = ORDER.indexOf(name);
  return i === -1 ? ORDER.length : i;
};
class FixedOrderSequencer extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    return [...files].sort((a, b) => rank(a) - rank(b) || a.moduleId.localeCompare(b.moduleId));
  }
}

export default defineConfig({
  test: {
    globalSetup: ['./test/global-setup.ts'],
    // Bestehende Tests prüfen alle Module; der MVP-Zuschnitt hat eigene Tests (modules.test.ts)
    env: { PULSE_MODULES: 'all' },
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
    sequence: { sequencer: FixedOrderSequencer },
  },
});
