# ADR-035: Tenant custom roles and localization

## Status

Accepted.

## Context

CMS tenants need role policies tailored to their editorial workflow and
regional date/number conventions. These settings must remain tenant scoped,
preserve safe built-in defaults, and never allow a custom role to grant tenant
ownership.

## Decisions

- Tenant owners can define roles based on viewer, editor, or admin. The chosen
  baseline permissions remain active; the role's permission list adds grants.
- Custom roles cannot grant `tenant:manage` or `roles:manage`. Only built-in
  owners manage roles and assign them to other tenant members.
- Memberships reference custom roles through a composite `(role_id,
  tenant_id)` foreign key. Custom roles and memberships remain protected by
  tenant RLS.
- Role create, edit, delete, and assignment operations are audited. The API
  resolves the active membership's current role permissions on each request.
- Each tenant stores a BCP 47 locale and IANA time zone. Defaults are `en` and
  `UTC` to preserve existing behavior. The selected tenant settings are
  included in session context and used for Admin Studio date/number display.
- Locale and time-zone settings do not change stored timestamps or API storage
  formats; timestamps remain UTC instants.

## Consequences

- The `custom_roles_localization` migration is additive and backfills existing
  tenants with defaults.
- Custom permissions can extend a baseline but cannot remove any built-in
  baseline permission. A future deny-policy feature would need a separate
  explicit authorization model.
- Changing locale or time zone affects presentation only; clients can still
  choose their own formatting.
