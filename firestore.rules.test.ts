/**
 * Security rules verification specification for CustoBase Firestore Rules.
 * Covers all 12 adversarial ("Dirty Dozen") payloads from security_spec.md.
 * Run with Firebase Emulator Suite (`firebase emulators:exec`) when testing locally.
 */

export interface SecurityTestCase {
  id: number;
  name: string;
  pillar: string;
  collectionPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  payload?: Record<string, unknown>;
}

export const DIRTY_DOZEN_SECURITY_TESTS: SecurityTestCase[] = [
  {
    id: 1,
    name: 'Unverified admin email spoof blocked on users/{uid}',
    pillar: 'Email Spoofing Guard',
    collectionPath: 'users/other-user',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Self-assigned admin role blocked on users/{uid} create',
    pillar: 'Tiered Identity Logic',
    collectionPath: 'users/employee-1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'employee-1', name: 'Mallory', email: 'm@example.com', role: 'admin', active: true },
  },
  {
    id: 3,
    name: 'Role escalation blocked on users/{uid} update',
    pillar: 'Action-Based Update Pattern',
    collectionPath: 'users/employee-1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { role: 'admin' },
  },
  {
    id: 4,
    name: 'Shadow ghost field rejected on ingredient update',
    pillar: 'Validation Blueprints (hasOnly)',
    collectionPath: 'ingredients/ing-001',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { baseCost: 25, isVerified: true },
  },
  {
    id: 5,
    name: 'Oversized / malformed document ID rejected',
    pillar: 'Path Variable Hardening',
    collectionPath: 'ingredients/' + 'a'.repeat(140),
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Negative or zero monetary amount rejected on transaction create',
    pillar: 'Validation Blueprints (Boundary Limits)',
    collectionPath: 'transactions/tx-neg',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { quantity: 0, unitAmount: -10, totalAmount: -10 },
  },
  {
    id: 7,
    name: 'Client-forged createdAt timestamp rejected',
    pillar: 'Temporal Integrity (request.time)',
    collectionPath: 'auditLogs/log-forged',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
  },
  {
    id: 8,
    name: 'Author userId spoofing rejected on transaction create',
    pillar: 'Identity Integrity',
    collectionPath: 'transactions/tx-spoof',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { userId: 'another-uid' },
  },
  {
    id: 9,
    name: 'Non-admin update on resolved alert blocked',
    pillar: 'Terminal State Locking',
    collectionPath: 'alerts/al-resolved',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { status: 'aberto' },
  },
  {
    id: 10,
    name: 'Audit log mutation permanently denied',
    pillar: 'Immutable Audit Trail',
    collectionPath: 'auditLogs/log-1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { summary: 'tampered' },
  },
  {
    id: 11,
    name: 'Cross-user PII profile read denied for non-admin',
    pillar: 'PII Isolation',
    collectionPath: 'users/other-uid',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Unbounded memberIds array (> 25) rejected',
    pillar: 'Total Array Guarding',
    collectionPath: 'categories/cat-dos',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { memberIds: Array.from({ length: 30 }, (_, i) => `u${i}`) },
  },
];
