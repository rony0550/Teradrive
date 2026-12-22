# Security Specification (TeraDrive)

## Data Invariants
1. A user can only read, create, update, or delete their own `userProfiles/{userId}` document (no collection listing).
2. A folder in `folders/{folderId}` must belong to `request.auth.uid`; `ownerId` and `createdAt` are immutable.
3. A file in `files/{fileId}` must belong to `request.auth.uid`; `ownerId`, `storageKey`, and `createdAt` are immutable.
4. A share link in `shareLinks/{shareCode}` must reference an existing file owned by `request.auth.uid` on creation; it must never contain owner email or plaintext passwords.
5. All `allow list` queries strictly evaluate `resource.data.ownerId == request.auth.uid`.
6. Every document ID matches `^[a-zA-Z0-9_\-]+$` and length `<= 128` (`<= 64` for `shareCode`).
7. All creation timestamps (`createdAt`, `updatedAt`) match `request.time`; updates set `updatedAt == request.time`.
8. Express server authenticates protected file/share endpoints by validating the bearer access token against Supabase (`GET {SUPABASE_URL}/auth/v1/user`); invalid or expired tokens are rejected with 401.
9. File uploads store random UUID `.bin` filenames inside a confined `uploads/` directory verified via `path.resolve` + trailing `path.sep` boundary check.
10. Remote URL uploads block loopback, private, and link-local IP ranges after DNS resolution (SSRF protection) and enforce a strict byte cap.
11. All Express file upload, remote upload, copy, and share-save routes enforce server-verified per-user quota (`usedBytes + incoming <= quotaBytes`) and plan-based per-file upload limits (`maxUploadBytes`).
12. All authenticated accounts are treated as verified; the email-verification gate was intentionally removed. Supabase Row Level Security enforces per-user data isolation for every read/write.
13. Public pricing configuration in `/publicConfig/pricing` allows single-document `get` only and rejects non-admin writes.

## Dirty Dozen Malicious Payloads (All Must Fail With PERMISSION_DENIED)
1. Unauthenticated read of `/userProfiles/user1`
2. Authenticated user `user2` reading `/userProfiles/user1` (PII isolation)
3. Authenticated user creating `/userProfiles/user1` with shadow field `isAdmin: true`
4. Authenticated user creating `/folders/bad..id` (ID poisoning)
5. Authenticated user creating `/folders/f1` with `ownerId: "victimUid"` (identity spoofing)
6. Authenticated user listing `/files` without `where('ownerId', '==', uid)` (query scraping)
7. Authenticated user updating `/files/f1` changing `ownerId` or `storageKey` (immutability breach)
8. Authenticated user updating `/files/f1` with `name` of 500 characters (resource poisoning)
9. Authenticated user updating `/files/f1` with shadow field `verified: true`
10. Authenticated user creating `/shareLinks/s1` referencing a `fileId` owned by another user
11. Unauthenticated user listing `/shareLinks`
12. Attacker replaying a forged or expired Supabase access token to a protected API route
