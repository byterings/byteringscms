# ADR-033: Tenant invitations and password recovery use expiring email tokens

**Status:** Accepted  
**Date:** 2026-12-04

## Context

Directly provisioning accounts with initial passwords makes onboarding manual
and gives administrators responsibility for handling credentials. Users also
need a secure way to recover accounts. Both flows must work across tenants
without exposing whether an email address has an account.

## Decision

- Tenant administrators can invite viewers, editors, and admins by email;
  owner access continues to use the existing owner-management flow.
- Each invitation contains a random 256-bit token. Only its SHA-256 hash is
  persisted. Invitations expire after seven days, can be resent by rotating
  the token, can be revoked, and are consumed once. Acceptance creates a new
  account or requires the existing account's password before adding tenant
  access. Suspended tenants cannot accept invitations.
- Password recovery uses a random 256-bit token with a one-hour expiry. Only
  the hash is stored. A successful reset consumes the token, changes the
  Argon2id password hash, deletes all user sessions, and records an audit event.
- Recovery always returns the same public response for known, unknown, and
  disabled email addresses. The server enforces a minimum response duration
  and rate-limits the endpoint. Delivery runs asynchronously so SMTP latency
  does not disclose account existence.
- Nodemailer sends plain-text messages over the configured `SMTP_URL`. Both
  `SMTP_URL` and `MAIL_FROM` must be set together. `APP_PUBLIC_URL` is the
  trusted base used to construct links; request host headers are not used.
- Email settings are optional at startup. Email actions return a clear
  unavailable error until they are configured.

## Consequences

- Existing installations continue to start without SMTP configuration.
- SMTP credentials must be kept in deployment secrets and `APP_PUBLIC_URL`
  must point to the public Admin Studio origin.
- If delivery fails, invitation creation is rolled back. Recovery still
  returns the generic response; delivery failure is logged without the
  recipient or token.
- Existing member creation by an administrator remains available for
  controlled local provisioning.
