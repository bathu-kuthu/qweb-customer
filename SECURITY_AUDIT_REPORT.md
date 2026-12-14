# Security Audit & Secret Hygiene Report — `quickora-web`

**Branch:** `agent/improvements`  
**Audit Date:** 2026-12-13  
**Scope:** Full static scan across tracked files in `d:\Quickora Delivery\quickora-web` (client source, Vite config, HTML, public assets, and Node verification scripts).  
**Git History Policy:** Zero git history rewriting performed (`git filter-branch` / `rebase` / `commit --amend` NOT used). All remediations replace literal values with environment-variable lookups or DOM-safe APIs on the current branch.

---

## 1. Executive Summary

| Category | Findings Before | Status After Remediation | Severity |
|---|---|---|---|
| Hardcoded Supabase URLs & Anon JWTs in `scripts/*.mjs` | 6 scripts | **Remediated** (loaded via `scripts/_env.mjs` from `.env` / `process.env`) | Medium |
| Hardcoded test account password in `scripts/test-avatar-storage-security.mjs` | 1 script (`TestSecurePassword123!`) | **Remediated** (`process.env.TEST_AVATAR_PASSWORD` or per-run CSPRNG `crypto.randomBytes`) | Medium |
| `.env` key prefix mismatch in legacy verification scripts | 4 scripts (`EXPO_PUBLIC_*` only) | **Remediated** (accepts both `VITE_*` and `EXPO_PUBLIC_*`) | Low |
| `innerHTML` DOM assignments on map markers / GIS mount | 2 files (`ActiveRideTracker.tsx`, `googleIdentity.ts`) | **Remediated** (replaced with `document.createElement` / `createElementNS` / `textContent` / `replaceChildren`) | Low |
| Client runtime config (`src/config/supabase.ts`, `src/services/olaMapsService.ts`) | Clean (already fail-closed / env-only) | **Verified Clean** | Info |
| CSPRNG for Ride OTP & Order Idempotency (`rideService.ts`, `catalogService.ts`) | Uses `window.crypto.getRandomValues` / `randomUUID` | **Verified Clean** | Info |

---

## 2. Remediated Files & Details

### 2.1 Hardcoded Credentials & Test Passwords Removed (`scripts/*.mjs`)
Added shared loader `scripts/_env.mjs` (`getEnvVar`, `requireSupabaseEnv`) which reads `process.env` and `quickora-web/.env` without embedding secrets in tracked code:

1. `scripts/inspect-grocery-db.mjs` — Replaced hardcoded `https://zoat...supabase.co` and anon JWT (`eyJ...MPCTQ`) with `requireSupabaseEnv()`.
2. `scripts/test-local-pois.mjs` — Replaced hardcoded Supabase URL and anon JWT (`eyJ...MPCTQ`) with `requireSupabaseEnv()`.
3. `scripts/test-catalog-queries.mjs` — Replaced hardcoded Supabase URL and anon JWT (`eyJ...MPCTQ`) with `requireSupabaseEnv()`.
4. `scripts/test-grocery-store-first-verification.mjs` — Replaced hardcoded Supabase URL and anon JWT (`eyJ...MPCTQ`) with `requireSupabaseEnv()`.
5. `scripts/verify-phase1-rides.mjs` — Replaced hardcoded Supabase URL and anon JWT (`eyJ...MPCTQ`) with `requireSupabaseEnv()`.
6. `scripts/test-avatar-storage-security.mjs` — Removed hardcoded fallback Supabase URL/JWT (`|| 'https://...'`, `|| 'eyJ...'`) and removed literal test password `'TestSecurePassword123!'` (now reads `TEST_AVATAR_PASSWORD` or generates an ephemeral CSPRNG password via `node:crypto` `randomBytes(16)`).
7. `scripts/check-constraint.mjs`, `scripts/test-ride-persistence-readonly.mjs`, `scripts/test-address-workflow.mjs`, `scripts/test-ola-maps-integration.mjs` — Updated to use `scripts/_env.mjs` supporting `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` / `VITE_OLA_API_KEY` as well as `EXPO_PUBLIC_*`.

### 2.2 XSS & DOM Hardening (`src/**`)
1. `src/components/Transport/ActiveRideTracker.tsx` — Replaced `pEl.innerHTML`, `dEl.innerHTML`, and `driverEl.innerHTML` template strings with strict DOM node construction (`document.createElement`, `.textContent`, and `document.createElementNS` for SVG icon elements). Zero `innerHTML` remains in `ActiveRideTracker.tsx`.
2. `src/utils/googleIdentity.ts` — Replaced `container.innerHTML = ''` with `container.replaceChildren()`.
3. `src/utils/quickoraMapStyle.ts` — Confirmed `createCrispPoiSprite()` uses HTML5 Canvas `fillText` / `strokeText` (not DOM HTML) and `sanitizeQuickoraPoiText()` strips control/newline characters before rendering.

### 2.3 Client Runtime & Authorization Checks
- `src/config/supabase.ts`: Strictly requires `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` / `VITE_SUPABASE_ANON_KEY` (throws on missing config; no hardcoded fallback URL or JWT).
- `src/context/AuthContext.tsx`: Uses PKCE auth flow, verifies email ownership (`isTrustedEmailVerified`) before legacy profile linking, skips ambiguous multi-match email links, and uses explicit column projections (`USER_PROFILE_COLUMNS`) instead of `select('*')`.
- `src/components/Profile/ProfileModal.tsx`: Enforces avatar MIME allowlist (`image/jpeg`, `image/png`, `image/webp` — SVG blocked) and `5 MB` max size client-side alongside Supabase Storage RLS.
- `quickora-web/.env`: Verified untracked by `.gitignore` (`*.env`). Contains only public/client-safe keys (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_GOOGLE_WEB_CLIENT_ID`). Zero service-role keys, SMTP secrets, or Redis tokens present in `quickora-web`.

---

## 3. Keys / Credentials Inventory & Rotation Guidance

> **Note:** Key previews below are strictly masked.

| Secret / Identifier | Masked Preview | Exposure Location (Prior) | Rotation / Action Required |
|---|---|---|---|
| Supabase Anon JWT (`zoatdppograoxpgifhbl`) | `eyJhbG...VMPCTQ` | 6 tracked scripts in `quickora-web/scripts/*.mjs` (also public client anon key used in browser bundles with RLS) | **Low/Optional (RLS-enforced public anon key)** — Still recommended to rotate Supabase JWT secret or migrate to publishable key (`sb_publishable_...`) during planned key hygiene window alongside M2's consolidated rotation. |
| Test Account Password (Avatar Storage Audit) | `TestSe...123!` | `quickora-web/scripts/test-avatar-storage-security.mjs` | **Low** — Purge/delete any `test_avatar_audit_*@quickora.test` throwaway test users in Supabase Auth if created during prior manual runs. |
| Service-Role / Brevo / Upstash / Cashfree Secrets | *(Not present in `quickora-web`)* | None in `quickora-web` | Cross-repo secret rotation (`cache_invalidate_secret`, `UPSTASH_REDIS_REST_TOKEN`, `brevo_key`, `google-services.json`) tracked in `Quickora/SECURITY_KEY_ROTATION_REPORT.md`. |

---

## 4. Verification Status

- Static regex scan across all non-binary, non-doc tracked files in `quickora-web`: **0** hardcoded JWTs, **0** hardcoded Supabase URLs, **0** hardcoded passwords, **0** `innerHTML` / `dangerouslySetInnerHTML` usages in `src/`.
- `node --check` passed on all `quickora-web/scripts/*.mjs`.
