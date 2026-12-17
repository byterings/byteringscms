# Releases and compatibility evidence

## Beta support

ByteContent uses one numeric release tag across GitHub, GHCR, and npm.
v0.1.8 is the self-hosted beta candidate. Use the same installer and platform
version when following the installation guide.

| Surface | Beta support |
| --- | --- |
| Prebuilt server images | Linux x86-64, Docker Engine with Compose v2, and PostgreSQL 17 bundled in Compose. Node.js 24 runs inside the images. |
| Editable Docker project | Docker Compose builds from the scaffolded source. Use Node.js 24 for the installer. |
| Native editable project or checkout | Node.js 24 and PostgreSQL 17. Check the release report for additional tested runtime versions. |
| SDK and CLI | TypeScript SDK and CLI on Node.js 24 or later. Native release CI exercises Nodes 24 and 25. |

Report issues on [GitHub](https://github.com/byterings/byteringscms/issues).
Include the release version, deployment mode, OS and architecture, relevant
output from `bytecontent doctor --json`, and steps to reproduce. Remove
credentials and private content from logs.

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
versioned API and Admin images to GHCR. When npm publishing is enabled, the
`verify-published` job installs the exact npm versions in a fresh directory,
builds and starts both native and editable Docker installations, and starts the public GHCR images through the
server installer. It exercises login, public content and media, the SDK, SMTP
link delivery, scheduled publishing, and tenant isolation. It also upgrades
a populated v0.1.7 installation, forces a failed rollout, and restores the
updater backup into an empty database and media directory. Review that job
before announcing the release. It uses a loopback HTTPS host and a test
certificate. Confirm DNS and publicly trusted TLS on the actual server.

Pull request CI checks the native installer against an unmigrated database
and exercises native project creation and resume from locally packed npm artifacts in a fresh consumer directory.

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
directory. Use a maintenance window and pause scheduled publishing or other
external jobs that write to the database. The CLI checks the compatibility
report and asks for confirmation. It pulls the target images, stops the API,
and writes checksummed database and local media backups under `backups/`.
It then changes the image pin, starts the target release (which applies
migrations), and checks readiness. Resume scheduled jobs after the checks
pass. Keep a copy of the backup off the server. Installations using S3 need a
separate object-store backup and the manual update procedure.

If startup fails, the CLI restores the previous image pin and checks whether
the previous release comes back. Database migrations may require restoring
the pre-update backup even after the image pin is restored. Use
`scripts/restore.mjs` to restore into an empty database and media directory,
then point the Compose services at the recovered data. Give the API container
user write access to restored local media before resuming uploads. If an
interrupted CLI leaves `.bytecontent-update.lock`, confirm no update is
running and check the image pin and service status before removing it.

For a native editable project or source checkout, use `bytecontent update:guide`
for runtime and CLI commands. Review the release notes and take a database and
media backup using the [backup guide](backup-restore.md). Merge the target
release source and lockfile with your customizations, rebuild, and explicitly
approve migrations after reviewing the changes. For a scaffolded project, you
can generate the target release in a separate directory to inspect its source.
Native updates are managed by the operator.

## Plugin directory and release evidence

`bytecontent marketplace:search [query]` and `marketplace:show <id>` inspect the
schema-validated current catalog. The CLI loads the registry asset attached to
the latest GitHub release and falls back to its bundled catalog when offline.
Each publishable entry needs publisher and
repository details, declared capabilities, an immutable artifact URL and
SHA-256 digest, plus the exact tested platform and Node.js versions. Releases
without a compatibility report are not described as tested. v0.1.6 published
the `cms-publishing` sample with a digest and compatibility evidence.
Release CI packages first-party plugin source in a JSON artifact,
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
