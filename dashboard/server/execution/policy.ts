import type { Environment, TestModule } from '../../src/types/index';
import { environmentStatus } from '../environments';

/**
 * Execution policy for REAL runs of Amway modules.
 *
 * Real execution requires ALL of the following. In Phase One none of them is satisfied,
 * so every real-run request is refused before a launch plan is even built.
 *
 *  1. REAL_EXECUTION_ENABLED (code constant) is true.            -> currently false
 *  2. The requested environment is QA (the only supported env).
 *  3. QA is configured for the Dashboard (environments.ts).         -> currently not configured
 *  4. The module has been explicitly approved after a safety review. -> no approvals exist
 *  5. The module's safety level is "read-only".
 *
 * Changing any of these requires a code change and explicit user approval.
 */
export const REAL_EXECUTION_ENABLED = false as const;

/** Module IDs approved for real execution after a separate safety review. Intentionally empty. */
export const APPROVED_REAL_MODULES: readonly string[] = [];

export function globalBlockers(): string[] {
  const blockers: string[] = [];
  if (!REAL_EXECUTION_ENABLED) {
    blockers.push('Real execution is disabled in the Dashboard backend (REAL_EXECUTION_ENABLED = false).');
  }
  const qa = environmentStatus().find((e) => e.name === 'QA');
  if (!qa?.configured) blockers.push('QA Not Configured: the Dashboard has no verified QA configuration.');
  if (APPROVED_REAL_MODULES.length === 0) {
    blockers.push('No module has been approved for real execution after a safety review.');
  }
  return blockers;
}

/** All reasons why a real run of this module in this environment is refused. */
export function realRunBlockers(m: TestModule, environment: Environment): string[] {
  const blockers = globalBlockers();
  if (environment !== 'QA') blockers.push(`Environment ${environment} is not supported. Only QA is supported.`);
  if (!APPROVED_REAL_MODULES.includes(m.id)) blockers.push(`Module ${m.id} is not approved for real execution.`);
  if (m.safety.level !== 'read-only') {
    blockers.push(`Module ${m.id} safety level is "${m.safety.level}"; only reviewed read-only modules may run.`);
  }
  return blockers;
}
