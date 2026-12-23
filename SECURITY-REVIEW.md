# Security Review

Date: 2026-12-14
Scope: Read-only review of the checked-out repository, including source, configuration, workflows, and available git history. No application code was changed.

## Executive Summary

No explicit obfuscated payload or clear hidden execution path was found in the checked-out source. Three actionable security concerns were identified:

| Severity | Finding | Confidence |
|---|---|---|
| High | Developer-ID allowlist grant for Discord user `746948200543420437` | 8/10 |
| Medium | Media redirect can trigger a blind SSRF request | 9/10 |
| Medium | Backup workflow executes an unpinned mutable installer | 9/10 |

Immediate owner action is recommended for the developer allowlist: verify authorization, remove the grant if unauthorized, rotate/revoke API keys created by that account, and review its Discord and repository activity.

## Findings

### 1. Developer allowlist grants privileged API-key access

**Severity:** High  
**Confidence:** 8/10  
**Location:**
- `src/lib/constants.ts:53`
- `src/lib/permissions.ts:14`
- `src/preconditions/DeveloperOnly.ts:5-11`
- `src/commands/admin.ts:28-30`
- `src/features/admin/apiKey.ts:14-38,41-59`

The Discord user ID `746948200543420437` is in `DEVELOPER_USER_IDS`. `DeveloperOnly` matches Discord user IDs directly and does not require an administrative Discord role. The `AdminOnly`/`DeveloperOnly` precondition group allows this developer identity to create, list, and revoke API keys.

API-key creation is sensitive: created keys can read balances and award tokens. Git history shows the ID was added by `iBreeilyRBLX` in commit `bff33f5` with the message `added bubabear to our nice little dev list`.

This finding confirms the privilege grant. It does not by itself prove malicious intent or unauthorized access.

**Recommended response:**
1. Verify that this Discord identity is authorized.
2. Remove the ID if it is not authorized.
3. Revoke API keys associated with or created by the identity.
4. Review Discord audit logs and key activity for the account.
5. Review and rotate repository, database, and Discord credentials if any unauthorized use is suspected.

### 2. Redirect handling may allow blind SSRF

**Severity:** Medium  
**Confidence:** 9/10  
**Location:**
- `src/lib/media/request.ts:44-51`
- `src/lib/media/request.ts:55-78`
- `src/lib/media/detect.ts:277-280` (arbitrary URL input reaches media handling)

The initial URL hostname is checked before `fetch()`, but `fetch()` follows redirects by default. The redirect destination is checked only after the redirecting fetch has completed. A public URL could therefore redirect the bot to a private or loopback destination, causing a blind server-side request.

**Recommended response:**
1. Set `redirect: 'manual'`.
2. Validate every redirect target before requesting it.
3. Revalidate DNS results immediately before connection and guard against DNS rebinding.
4. Continue denying non-unicast and otherwise unsuitable destinations.

### 3. Database backup workflow executes a mutable installer

**Severity:** Medium  
**Confidence:** 9/10  
**Location:**
- `.github/workflows/db-backup.yml:84`

The backup workflow runs `curl -fsSL https://rclone.org/install.sh | sudo bash` instead of installing a pinned, integrity-verified rclone release. The workflow uses backup credentials and database secrets, so compromise of the installer endpoint or upstream content could expose those credentials or execution data.

**Recommended response:**
1. Pin an rclone release version.
2. Download the release archive and verify a published checksum or signature.
3. Use the verified binary without piping remote script content directly into `sudo bash`.
4. Apply least-privilege repository secrets and environment scoping.

## Scope and Limitations

- The tracked `.env` was not inspected; `.env` is ignored and local-only in this checkout.
- The ignored helper files `clearCommands.ts` and `qaAccessCheck.ts` are not present and could not be reviewed.
- No production host filesystem, running process list, Cloudflare configuration, deployed secrets, Discord audit logs, database audit logs, or external-host configuration was available for review.
- Commit history was available, but this review did not prove that every historical commit by a given author is legitimate or that an account was authorized.
- No credential-like values were found in tracked files.

## Further Concerns

1. The untracked/ignored production configuration may contain additional credentials or developer/operator tooling not visible in the repository.
2. API-key issuance should be audited for keys created recently and for keys whose creator or use no longer matches current authorization.
3. Repository, Discord, Cloudflare, database, R2, Google Drive, and Roblox Secrets credentials should be considered for rotation if the developer removal follows a misconduct incident.
4. Preserve relevant Discord audit logs, repository logs, workflow runs, API-key audit records, database logs, and Cloudflare access logs before removing accounts or revoking credentials.
5. Review GitHub repository ownership, deploy keys, personal access tokens, Actions secrets, branch protection, enrolled collaborators, webhook endpoints, and service accounts.
6. Review self-hosted runners or production hosts for untracked scripts, cron jobs, SSH keys, reverse tunnels, unexpected users, and modified environment files.
7. Review database backup destinations and credential scope; ensure backups cannot be altered or deleted by the departing account.
