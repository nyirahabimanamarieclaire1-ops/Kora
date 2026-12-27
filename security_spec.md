# Security Specification — Kora Social Platform

## 1. Data Invariants
- Public creator profiles (`/users/{userId}`) contain zero PII (`email`, `phone`, `address` are strictly isolated in `/users/{userId}/private/settings`).
- Private settings, saved bookmarks, blocked accounts, and notifications are readable and writable only by the owner (or verified admin where applicable).
- Conversations restrict read/write strictly to users listed in `participantIds` (bounded to max 12 UIDs); messages check parent conversation membership via `get()`.
- Posts with `visibility: 'public'` are publicly readable; `private` or `followers` posts restrict read access to the author or verified admin.
- Reports are created only with `status: 'open'` and `reporterId == request.auth.uid`; reporters can read their own reports, and only verified admins can transition report status.
- Resolved reports and ended live sessions are terminally locked against non-admin updates.
- Every document write requires authenticated verified email (`request.auth.token.email_verified == true`), strict key allowlists (`hasAll`/`hasOnly`), exact size limits, and server timestamp integrity (`request.time`).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Identity Spoofing on Post Create**: User A posts with `authorId: "userB"`. Must fail (`authorId == request.auth.uid`).
2. **PII Leak Read**: User A reads `/users/userB/private/settings`. Must fail (`isOwner(userId)`).
3. **Shadow Field Injection on Profile**: User adds `isVerified: true` or `role: "admin"` to `/users/userA`. Must fail (`hasOnly`).
4. **Unverified Admin Email Spoof**: Token has `email: "nyirahabimanamarieclaire1@gmail.com"` with `email_verified: false`. Must fail (`email_verified == true`).
5. **Poisoned Document ID**: Client writes `/posts/` with a 1,500-char ID or invalid characters (`../bad`). Must fail (`isValidId()`).
6. **Unauthorized Conversation Read**: User C lists `/conversations` or reads `/conversations/convAB/messages/msg1` where C is not in `participantIds`. Must fail (`request.auth.uid in resource.data.participantIds`).
7. **Forged Timestamp**: Client writes `createdAt` in the past or future instead of `serverTimestamp()`. Must fail (`createdAt == request.time`).
8. **Report Self-Resolution**: Reporter creates report and tries to update `status` to `'resolved'`. Must fail (only admin can update report status).
9. **Terminal State Overwrite**: Non-admin modifies a `resolved` report or `ended` live session. Must fail.
10. **Array Exhaustion Attack**: Client submits 500 hashtags on a post or 100 participants in a conversation. Must fail (`size() <= 10` / `size() <= 12`).
11. **Value Poisoning on Update**: User updates post `likesCount` with a string `"9999"` or negative number `-5`. Must fail (`isValidPost()`).
12. **Blanket List Query Scraping**: Non-owner runs unfiltered `list` on `/reports` or `/users/{other}/notifications`. Must fail (`resource.data.reporterId == request.auth.uid` / `isOwner(userId)`).
