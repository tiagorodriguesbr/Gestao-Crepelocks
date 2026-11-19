# CustoBase — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Master Workspace Gate**: Every operational document (`categories`, `ingredients`, `recipes`, `products`, `alerts`, `transactions`, `auditLogs`, `backupHistory`) carries `ownerId` and a bounded `memberIds` array (`1 <= size <= 25`). Membership revocation on `workspaceMeta/default` synchronously blocks writes across all operational collections.
2. **Verified Identity Only**: Every read and write requires `request.auth != null && request.auth.token.email_verified == true`.
3. **Zero Privilege Escalation**: Non-admin users cannot create `admins/{uid}` documents, cannot self-assign `role: "admin"` in `users/{uid}`, and cannot alter `role` or `active` on update.
4. **PII Isolation**: User profiles (`users/{uid}`) containing emails are readable strictly by the profile owner (`request.auth.uid == uid`) or administrators — never via blanket signed-in reads.
5. **Positive Monetary & Numeric Integrity**: Ingredient prices, `baseCost` (when non-null), transaction `quantity`, `unitAmount`, `totalAmount`, and product `sellingPrice` must be strictly positive numbers; `alertThresholdPct` must be `> 0 && <= 500`.
6. **Temporal Integrity**: `createdAt` must equal `request.time` on create and remain immutable on update; `updatedAt` must equal `request.time` on create/update.
7. **Terminal State Locking**: Once a `PriceAlert` reaches `status == "resolvido"`, non-admin users cannot re-open or modify it.
8. **Immutable Audit Trail**: `auditLogs` cannot be modified after creation (`allow update: if false`), and only admins can purge expired logs during retention cleanup.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unverified Admin Email Spoof**: Request with `email: "tiago.rodrigues2933@gmail.com"` and `email_verified: false` reading `users/otherUid`.
2. **Self-Assigned Admin Registration**: Non-admin creating `users/{ownUid}` with `role: "admin"`.
3. **Role Escalation Update**: Employee updating `users/{ownUid}` with `{ role: "admin", updatedAt: serverTimestamp() }`.
4. **Shadow Field Injection on Ingredient**: Member updating `ingredients/ing-001` with `{ prices: {...}, isVerified: true, updatedAt: serverTimestamp() }`.
5. **Path ID Poisoning**: Creating `ingredients/` with a 150-character invalid ID containing spaces/slashes.
6. **Negative Monetary Value**: Creating `transactions/tx-bad` with `unitAmount: -15.0` or `quantity: 0`.
7. **Client Forged Timestamp**: Creating `auditLogs/log-1` with client timestamp instead of `serverTimestamp()` (`request.time`).
8. **Author UID Spoofing**: Creating `transactions/tx-spoof` with `userId: "victim-uid"` != `request.auth.uid`.
9. **Terminal Alert Tampering**: Employee updating `alerts/al-1` whose existing status is `"resolvido"` back to `"aberto"`.
10. **Audit Log Tampering**: Updating `auditLogs/log-1` with `{ summary: "erased" }`.
11. **PII Cross-User Read**: Employee reading `users/{anotherUid}` directly via `get`.
12. **Unbounded Array / DoW Attack**: Creating `categories/cat-dos` with 30 entries in `memberIds` or a 5,000-character `name`.
