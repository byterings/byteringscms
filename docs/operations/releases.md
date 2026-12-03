# Releases and compatibility evidence

Platform releases are tagged `vX.Y.Z`, matching
`packages/cli/release-support.json`. Before a release tag is created:

1. Update the platform version, installer version, and support metadata.
2. Update the CLI, SDK, and contracts versions when those packages change;
   record each version in the support metadata.
3. Update `.nvmrc`, Dockerfiles, and the compatibility matrix when the
   supported runtime range changes.
4. Run formatting, lint, typecheck, unit/integration tests, and end-to-end
   checks on Node.js 24 and 25 and PostgreSQL 17. The CLI and installer engine
   floor is Node.js 24; later majors are accepted, with exact support evidence
   reported only for majors that CI has tested. Docker images currently run
   Node.js 24 internally.
5. Confirm the Docker daemon can build and start the production Compose stack.

Pushing a `v*` tag starts `.github/workflows/release-compatibility.yml`. It
checks native tests on Node.js 24 and 25 and Docker Compose readiness on Node.js
24 against PostgreSQL 17. Docker CI starts both the HTTPS server Compose stack
and the loopback-only local stack, and requires each API to become ready. The
Docker check also mounts a digest-pinned plugin and requires the API logs to
confirm it was accepted. Native isolated lock tests and the
plugin behavior suite run in CI. It creates a report with the CI run URL and
commit, and attaches the report to the GitHub release. The workflow creates the
release if the tag was pushed directly, or replaces its assets if the release
already exists. The report distinguishes
actual passing test combinations from the open-ended Node.js support floor.
The workflow then publishes
versioned API and Admin images to GHCR.

The first GHCR release packages must be made public in GitHub Packages before
`create-bytecontent` can install them without a registry login. Set the
repository variable `PUBLISH_NPM=true` and the Actions secret `NPM_TOKEN` to
enable publication of the contracts, SDK, CLI, and installer to npm. Without
those settings, the release workflow still verifies and publishes the GitHub
release and images, but the `npx` installer will not be available from npm.

`@byterings-dev/contracts`, `@byterings-dev/sdk`, and `@byterings-dev/cli` have
independent versions recorded in release metadata. `create-bytecontent` is
published as the unscoped installer command. All four packages identify this
repository in their npm metadata for trusted-publisher configuration. The installer version
tracks the platform release because it selects the matching container image.
Never label a compatibility combination as tested unless its release report
contains a passing result for that exact Node.js, PostgreSQL, and deployment
combination.

## Updating a Docker installation

Run `bytecontent update --mode docker --version X.Y.Z` from the installation
directory. The CLI downloads the tagged compatibility report and refuses a
release without passing Docker evidence for a supported runtime/database
combination. It then writes checksummed database and media backups under
`backups/`, asks before changing the image pin (the API runs migrations on
startup), pulls and starts the target release, and checks the public readiness
endpoint. Keep the backup outside the server before deleting or replacing the
installation. If startup fails, the CLI restores the previous image pin and
attempts to restart it; database migrations may not be reversible, so restore
the pre-update backup if the old release cannot use the migrated database.
The backup manifest uses the same database/media format as
`docs/operations/backup-restore.md`; restore into an empty database and storage
directory with `scripts/restore.mjs`, then point the Compose services at those
restored locations before restarting.

For a native source checkout, use `bytecontent update:guide` for runtime and
CLI commands. Review the release notes, ensure the working tree is clean, take
a database and media backup using `docs/operations/backup-restore.md`, update
the checkout and lockfile together, rebuild, and explicitly approve migrations
after reviewing the diff. The CLI does not automatically change a native Git
checkout or install Node.js because those operations depend on the operator's
source-control and runtime manager.

## Plugin directory and release evidence

`bytecontent marketplace:search [query]` and `marketplace:show <id>` inspect the
schema-validated current catalog. The CLI loads the registry asset attached to
the latest GitHub release and falls back to its bundled catalog when offline.
Each publishable entry needs publisher and
repository details, declared capabilities, an immutable artifact URL and
SHA-256 digest, plus the exact tested platform and Node.js versions. Releases
without a compatibility report are not described as tested. The
`cms-publishing` sample is listed without a release artifact; it is present in
the source checkout, but it is not remotely installable or updatable from the
CLI yet. Release CI packages first-party plugin source in a JSON artifact,
records its SHA-256 digest and links the per-runtime plugin evidence to the
platform report. The npm release package includes that release's generated
catalog; future CLIs refresh the catalog from the latest GitHub release.

For native and Docker installations, `plugin:install <directory>` and
`plugin:update <directory>` validate the manifest, reject symlinks, show the
declared capabilities and source digest, and require explicit trust approval.
The source is staged and installed atomically; version/digest pins are stored
in `.bytecontent/plugins.lock.json`. `plugins:verify` detects later file or
manifest edits, declared platform ranges are checked, and the API verifies the
pin before loading code. Plugin dependencies must be bundled; dependency
installation is rejected. Docker installs persist through read-only Compose
bind mounts and restart the API automatically; native installs need a manual
restart. `marketplace:install <id> [version]` and
`marketplace:update <id> [version]` use the live release catalog, verify the
artifact digest and fetch the linked compatibility report. Installation is
refused unless the report has a passing result for the selected plugin version,
platform version, Node.js, PostgreSQL and deployment type. Artifacts are
limited to 25 MiB and 1,000 regular files; paths are validated before files
are written. The publisher, repository, capabilities, digest, and evidence URL
are shown before the operator approves running the code.

Plugins are trusted server-side code, not sandboxed extensions. A public
submission flow, publisher identity verification, signing keys, moderation,
revocation and independent signing-key verification remain operational work.
The current catalog and SHA-256 digest are served by the official GitHub
release, and installers require an explicit trust approval. Do not list an
artifact until CI has checked its manifest and run the plugin against the
supported platform/runtime matrix.
