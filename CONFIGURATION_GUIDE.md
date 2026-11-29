# PlagiShield AI — Configuration & Integration Guide

This guide explains how to configure **Two-Factor Authentication (2FA)**, **Email Notifications**, **External Integrations** (Google Drive, Microsoft 365 / OneDrive, Canvas LMS, Moodle LMS), and **Server Environment Variables**.

---

## 1. Core Server Environment Variables (`.env` & Vercel)

Set these in your local `.env` and in **Vercel → Project Settings → Environment Variables**:

| Variable | Required | Purpose |
| --- | --- | --- |
| `SUPABASE_URL` / `VITE_SUPABASE_URL` | Yes | Your Supabase project URL |
| `SUPABASE_PUBLISHABLE_KEY` / `VITE_SUPABASE_PUBLISHABLE_KEY` | Yes | Supabase anon/publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Server-side privileged DB & storage access |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `GEMINI_API_KEY` | Yes (for AI) | Powers Analysis, Paper Improver, Humanizer, Reference Finder & AI Summaries |
| `SCOPUS_API_KEY` | Optional | Enables direct Elsevier Scopus API searches alongside Crossref/OpenAlex/DBLP/arXiv |
| `VITE_APP_URL` | Recommended | Canonical URL (`https://plagishieldai.vercel.app`) |

---

## 2. Two-Factor Authentication (2FA / TOTP)

Currently, Two-Factor Authentication displays **Not configured** because TOTP enrollment requires enabling MFA in Supabase and wiring the enrollment flow.

### How to Enable in Supabase:
1. Open **Supabase Dashboard → Authentication → Multi-Factor Authentication (MFA)**.
2. Enable **TOTP (Time-based One-Time Password)** (Authenticator App).
3. Save changes.

### Implementing Enrollment in App:
- Use `supabase.auth.mfa.enroll({ factorType: "totp" })` to generate the QR code URI for Google Authenticator / Authy / 1Password.
- Verify the 6-digit code with `supabase.auth.mfa.challengeAndVerify({ factorId, code })`.
- Enforce AAL2 on sensitive routes via `supabase.auth.mfa.getAuthenticatorAssuranceLevel()`.

---

## 3. Email Notifications

Currently, **Email notifications** displays **Not configured** because no outbound email delivery provider is connected.

### Option A: Supabase Custom SMTP (Recommended for Auth & System Emails)
1. Create an account with **Resend**, **SendGrid**, **Postmark**, or **Amazon SES** and verify your sending domain.
2. In **Supabase Dashboard → Project Settings → Authentication → SMTP Settings**, enable **Custom SMTP** and enter your host, port (`587` or `465`), username, and API password.

### Option B: Transactional Alerts (Analysis Complete / Flagged Documents / Digests)
1. Add `RESEND_API_KEY` (or your SMTP credentials) to `.env` and Vercel Environment Variables.
2. Create a server helper (e.g. `src/lib/email.server.ts`) that calls `https://api.resend.com/emails` at the end of `src/lib/analysis.functions.ts` when `similarity_score` exceeds a threshold or an analysis completes.
3. Persist user notification preferences (`analysis_complete`, `flagged_alerts`, `weekly_digest`) in a Supabase `user_preferences` table.

---

## 4. External Integrations (Google Drive, OneDrive, Canvas, Moodle)

The four connectors in **Settings → Integrations** are currently shown for planning only and require server-side OAuth or API tokens to transfer files:

### Google Drive
1. Create a project in **Google Cloud Console** and enable the **Google Drive API**.
2. Configure the **OAuth Consent Screen** and add `https://www.googleapis.com/auth/drive.readonly` scope.
3. Create **OAuth 2.0 Client Credentials** with redirect URI:
   `https://plagishieldai.vercel.app/api/integrations/google-drive/callback`
4. Store `GOOGLE_DRIVE_CLIENT_ID` and `GOOGLE_DRIVE_CLIENT_SECRET` in server environment variables and implement server-side token exchange + file download into Supabase Storage.

### Microsoft 365 / OneDrive
1. Register an app in **Microsoft Entra ID (Azure Portal) → App registrations**.
2. Add Microsoft Graph delegated permissions: `Files.Read`, `offline_access`, `User.Read`.
3. Add redirect URI:
   `https://plagishieldai.vercel.app/api/integrations/onedrive/callback`
4. Store `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` in server environment variables and query `https://graph.microsoft.com/v1.0/me/drive/root/children`.

### Canvas LMS
1. In your institution's **Canvas Admin → Developer Keys** (or Account Settings → Approved Integrations), generate an **OAuth2 Developer Key** or **API Access Token**.
2. Store `CANVAS_BASE_URL` (e.g. `https://your-school.instructure.com`) and `CANVAS_API_TOKEN` on the server.
3. Use Canvas REST API (`/api/v1/courses/:course_id/assignments/:id/submissions`) on the server to pull student submissions into PlagiShield AI.

### Moodle LMS
1. In **Moodle Site Administration → Server → Web services**:
   - Enable **Web services** and **REST protocol**.
   - Create an External Service with `mod_assign_get_submissions` and `core_files_get_files` capabilities.
   - Generate a **Web Service Token** for the service user.
2. Store `MOODLE_SITE_URL` and `MOODLE_WS_TOKEN` on the server and call `/webservice/rest/server.php` via a server function.
