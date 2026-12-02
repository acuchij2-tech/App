/**
 * Phase 0 Dirty Dozen Security Test Matrix for FISCACONTA•v3.0.0 Firestore Rules.
 * Validates structurally that all 12 adversarial vectors align with firestore.rules invariants.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  payload?: Record<string, unknown>;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated Write',
    path: '/users/user_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'user_1', displayName: 'Anon' },
  },
  {
    id: 2,
    name: 'Unverified Email Write',
    path: '/driveSyncItems/item_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { ownerUid: 'user_1', driveFileId: 'file_1', fileName: 'test.xml' },
  },
  {
    id: 3,
    name: 'Identity Spoofing on Create',
    path: '/driveSyncItems/item_2',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { ownerUid: 'victim_uid', driveFileId: 'file_1', fileName: 'spoof.xml' },
  },
  {
    id: 4,
    name: 'Shadow / Ghost Field Injection',
    path: '/driveSyncItems/item_3',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: {
      ownerUid: 'user_1',
      driveFileId: 'file_1',
      fileName: 'cfdi.xml',
      mimeType: 'application/xml',
      category: 'CFDI_XML',
      isAdmin: true,
    },
  },
  {
    id: 5,
    name: 'Missing Required Field',
    path: '/driveSyncItems/item_4',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { ownerUid: 'user_1', fileName: 'incomplete.xml' },
  },
  {
    id: 6,
    name: 'Path ID Poisoning',
    path: `/driveSyncItems/${'x'.repeat(200)}`,
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'String Boundary Overflow',
    path: '/driveSyncItems/item_5',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { ownerUid: 'user_1', fileName: 'a'.repeat(500) },
  },
  {
    id: 8,
    name: 'Invalid Category Enum',
    path: '/driveSyncItems/item_6',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { ownerUid: 'user_1', category: 'INVALID_CATEGORY' },
  },
  {
    id: 9,
    name: 'Client-Forged Timestamp',
    path: '/driveSyncItems/item_7',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { ownerUid: 'user_1', createdAt: '2020-01-01T00:00:00Z' },
  },
  {
    id: 10,
    name: 'Immortal Field Mutation on Update',
    path: '/driveSyncItems/item_8',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { ownerUid: 'other_user' },
  },
  {
    id: 11,
    name: 'Cross-Tenant PII Read',
    path: '/users/victim_uid/private/info',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Blanket Collection List Scrape',
    path: '/driveSyncItems',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
  },
];
