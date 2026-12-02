# Security Specification — FISCACONTA•v3.0.0 Firestore Rules

## 1. Data Invariants
1. **Default-Deny Baseline**: Every unspecified collection and subcollection path must fail closed (`allow read, write: if false;`).
2. **Verified Identity & Ownership**: Every read/write to `/users/{userId}`, `/users/{userId}/private/{docId}`, and `/driveSyncItems/{itemId}` requires an authenticated user with `request.auth.token.email_verified == true`.
3. **PII Isolation (Split Collection)**: Email addresses are strictly isolated in `/users/{userId}/private/info` and readable/writable only by `request.auth.uid == userId`. `/users/{userId}` holds only `uid`, `displayName`, and `updatedAt`.
4. **Path ID & Payload Boundary Hardening**: Every document ID path variable (`userId`, `docId`, `itemId`) must pass `isValidId()` (`<= 128` chars, `^[a-zA-Z0-9_\-]+$`). Every string field enforces strict `.size()` bounds.
5. **Temporal Integrity & Immutability**: `createdAt` and `updatedAt` must equal `request.time`. On update, `uid`, `ownerUid`, and `createdAt` cannot change, and `affectedKeys().hasOnly(...)` restricts mutable fields by action.
6. **Zero Trust List Queries**: `allow list` on `/driveSyncItems/{itemId}` explicitly enforces `resource.data.ownerUid == request.auth.uid` on the rule side.

## 2. The "Dirty Dozen" Payloads (Expected: `PERMISSION_DENIED`)
1. **Unauthenticated Write**: `{ uid: "u1", displayName: "Anon", updatedAt: SERVER_TIMESTAMP }` with `auth = null`.
2. **Unverified Email Write**: `{ ownerUid: "u1", ... }` with `auth = { uid: "u1", token: { email_verified: false } }`.
3. **Identity Spoofing on Create**: `POST /driveSyncItems/item1` with `ownerUid: "victim_uid"` while authenticated as `"attacker_uid"`.
4. **Shadow / Ghost Field Injection**: `{ ownerUid: "u1", driveFileId: "d1", fileName: "a.xml", mimeType: "text/xml", category: "CFDI_XML", isAdmin: true, createdAt: SERVER_TIMESTAMP, updatedAt: SERVER_TIMESTAMP }`.
5. **Missing Required Field**: `{ ownerUid: "u1", fileName: "missing.xml" }`.
6. **ID Poisoning (Oversized / Invalid Chars)**: Path `/driveSyncItems/${"a".repeat(200)}` or `/driveSyncItems/bad$id`.
7. **Denial of Wallet String Overflow**: `fileName: "x".repeat(500)` exceeding `maxLength: 255`.
8. **Invalid Category Enum**: `category: "EXECUTABLE_PAYLOAD"` instead of allowed enum values.
9. **Client-Forged Timestamp**: `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`.
10. **Immortal Field Mutation on Update**: Updating `ownerUid` or `createdAt` on an existing `/driveSyncItems/{itemId}`.
11. **Cross-Tenant PII Read**: Reading `/users/victim_uid/private/info` while signed in as `attacker_uid`.
12. **Blanket Collection List Scrape**: Querying `collection(db, "driveSyncItems")` without `where("ownerUid", "==", request.auth.uid)`.
