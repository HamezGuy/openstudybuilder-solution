# OpenStudyBuilder — Public Mono-Repo

OpenStudyBuilder is a clinical trial metadata management solution. This
repository holds the open-source components: the API, the web frontend, the
Neo4j database setup, the data importers and exporter, the schema migrations,
and the test suites.

## Repository layout

| Directory | Purpose | Stack |
|---|---|---|
| `api/` | REST API. Hosts FastAPI apps off one codebase: `clinical_mdr_api` (port 8000), `extensions` (8009). External read access: see the `consumer_sample` extension ([README](api/extensions/consumer_sample/README.md)) | Python, FastAPI, Neo4j |
| `frontend/` | OpenStudyBuilder web application | Vue 3, Vite, npm |
| `db/` | Neo4j database setup, initialisation, backup and restore | Docker, Python |
| `db_schema_migration/` | Numbered schema migrations and data corrections | Python |
| `import_standards/` | CDISC controlled terminology and data model import | Python |
| `import_sponsor_data/` | Sponsor codelists, dictionaries and mock study data import | Python |
| `export/` | Study data export | Python |
| `osb_auth/` | Shared API client and login (httpx2, Authlib) for the migrations, data corrections, exports and verifications | Python |
| `documentation_portal/` | Documentation site | VitePress, npm |
| `system_tests/` | End-to-end tests: `ui-tests/` (web application) and `neodash-test/` (NeoDash reports) | Cypress, npm |
| `verifications/` | Database and API verification suite | Python, pytest-bdd |
| `load_tests/` | Load tests | Python, Locust |
| `_tools/` | Shared tooling. `build_sbom.py` backs every component's `build-sbom` script | Python |

Each directory has its own README covering what is specific to it. Setup that
several components share is documented here and linked from there.

### SBOM checks

[`_tools/build_sbom.py`](_tools/build_sbom.py) generates the component SBOMs.
The **PR required checks** workflow runs it centrally in **generated_files / sync**
on every pull request. Both warnings and errors fail generation and therefore
block the aggregated **required** check.

Missing licence files must be supplied in the component's `doc/licenses/`
directory. A fallback must match the installed package version; unversioned or
wrong-version fallbacks are still included in the SBOM but raise a blocking warning.
The exit code combines these bits: **1** for warnings, **2** for missing fallback
licences, and **4** for missing required Python packages.

In GitHub Actions, the script automatically emits warning/error annotations.
The workflow continues through all SBOM generators after licence findings, while
keeping failed steps and the job failed. Its final **Publish combined SBOM summary**
step shows one table of components, warning/error counts, and error codes, followed
by all findings grouped by component. Components without a completed generator
(for example, because installation failed) are marked **Not run**, not passed.
Full messages remain in the **Regenerate ... SBOM** step logs.

The workflow sets `SBOM_REPORT_PATH` to collect component results across steps,
then runs `python3 _tools/build_sbom.py --github-summary-from "$SBOM_REPORT_PATH"
--components ...` to publish the combined summary. Without `SBOM_REPORT_PATH`,
a GitHub Actions invocation writes a single-component table directly to its step
summary. Local runs retain ordinary Python logging; `--ado` retains Azure DevOps
formatting.

## AccuraTrial fork

This checkout is the AccuraTrial fork of OpenStudyBuilder. It tracks upstream
releases (currently **2.13.0**) and adds the platform integration described
below. Upstream's component READMEs apply unchanged unless this section says
otherwise.

Since 2.11.0 every Python component is built and run with uv and poe instead of
Pipenv. The API image differs from upstream's in one respect: it runs
`/app/.venv/bin/python -m uvicorn` as PID 1 (upstream runs `uv run uvicorn`),
because Command Center's delegated-capability check requires a `.../bin/python`
PID 1, and it sets `UV_NO_DEV=1` so nothing syncs the dev group at runtime.
Command Center's OpenStudyBuilder schema upgrade runs the importer and the
migrator with uv too, and refuses an image whose label names another runner.

Before upgrading an existing database to 2.13, review the
[release notes](CHANGELOG.md) and do these steps in order:

1. Run the database on Neo4j 2026.09 or later. The stack now pins 2026.11.0.
2. Make Cypher 25 the default language of the database. The API's queries use its
   functions (`coll.distinct`, `coll.sort`, …) without naming the language, and an
   upgraded database keeps the language it was created with. The upstream release
   notes do not mention this. Connected to the `system` database:

   ```cypher
   SHOW DATABASES YIELD name, defaultLanguage;
   ALTER DATABASE mdrdb SET DEFAULT LANGUAGE CYPHER 25;
   ```

3. Run [migration 024](db_schema_migration/migrations/migration_overview_024.md)
   again, also when it already ran for 2.12. It now moves sponsor-defined codelists
   to the new `OSB CT` catalogue, where the API looks them up, and it can be repeated.

Semantic search is optional, and its search mode is hidden behind the
`semantic_search` feature flag. The API still stores an embedding whenever a codelist
or term name is saved. For that it loads a language model of about 0.5 GB, which it
downloads from Hugging Face on first use unless the image was built with
`PRELOAD_EMBEDDING_MODEL=true`. A save never fails because of it. Set
`EMBEDDING_ENABLED=false` on a host that is short of memory or has no way out to the
internet. To make existing names searchable by meaning, run
`uv run --group semantic poe migrate_semantic` in `db_schema_migration/` once.

What 2.13 changes for the fork's users: study data suppliers are added with `POST`
and edited with `PATCH` instead of `PUT`, the consumer API returns therapeutic areas,
indications and diagnosis groups as dictionary terms, and the `standards_import`
feature flag is off by default. The idle sign-out (`IDLE_TIMEOUT_ENABLED`) works only
with OpenStudyBuilder's own login, so it does nothing behind Command Center.

The fork keeps `NEO4J_MDR_AUTH_PASSWORD` as a build secret. Runtime uses
`NEO4J_PASSWORD` and `OSB_NEO4J_DSN`. Standards Import defaults to that same
database and requires the `Library.Import` role when RBAC is enabled. The
delegated profile keeps this role disabled by default. To enable imports for
delegated users, explicitly include it in `OIDC_ALLOWED_ROLES` alongside the
other approved roles and have the issuer grant it to authorized users. Set
`STANDARDS_IMPORT_STAGING_DSN` for a separate staging connection or
`STANDARDS_IMPORT_ENABLED=false` to omit those routes from the main API.

### Command Center deployment

In the AccuraTrial platform, OpenStudyBuilder is a private, authenticated child
application behind Command Center:

- Command Center owns interactive login and issues five-minute RS256 tokens with
  audience `accuratrial-openstudybuilder`.
- OSB API/RBAC stays enabled; the Vue OAuth UI stays disabled to avoid a second
  login. Browser API traffic must enter through the managed OSB origin so Command
  Center can inject the audience token.
- Command Center proxies the whole OSB origin to the `frontend` container, which
  must therefore proxy `/api`, `/consumer-api`, `/extensions-api`, `/doc` and
  `/neodash` itself. The fork's `frontend/Dockerfile` defaults to
  `NGINX_CONF=standalone` for that reason; upstream's default `gateway` variant
  serves only the static SPA.
- Native OSB, Neo4j, and NeoDash ports must not be publicly exposed.
- The production override disables NeoDash standalone login and removes the
  Neo4j username/password from its browser-readable configuration. Treat
  NeoDash as an optional private administrative tool until a server-side,
  Command Center-authorized database bridge is implemented.
- Production configuration starts from `.env.production.example`.
- Production starts from immutable images only, with the three compose files of
  *Estate host* below, the signing overlay last:
  `docker compose --env-file .env.production -f compose.yaml -f
  compose.production.yaml -f compose.production-signing.yml up -d --no-build`.
  Without `compose.production-signing.yml` the APIs are recreated without the
  production posture, delegated claims and review signing it sets.
- OSB sends nothing to an EDC. A study reaches it through the semantic layer and
  Command Center. `MAPPING_AUTHORITY_MODE` decides how the EDC study bundle
  (`GET /integrations/edc/studies/{uid}/study-bundle`) is served: `shadow` exports
  it as a draft for review, `enforced` refuses it.

Never copy the EDC JWT signing secret into this repository. OSB trusts only
Command Center's HTTPS discovery/JWKS endpoint.

### Authenticated receipt signing in Docker

The main API reads its signing-service bearer credential from
`OSB_PLATFORM_SIGNING_TOKEN_FILE`. For the root compose stack, set that variable
in the selected environment file to the absolute path of an existing **host
file**, then explicitly add `-f compose.signing.yaml` after the other compose
files. For example, validate the combined configuration without displaying its
environment values:

```sh
docker compose --env-file .env -f compose.yaml -f compose.signing.yaml config --quiet
```

Use the same file list for the approved deployment command. When also using
`compose.production.yaml`, put the signing overlay last. Without this overlay,
the base stack keeps its existing behavior and requires no token file.

The overlay mounts only that file, read-only, into the main API at
`/run/secrets/osb-platform-signing-token` and supplies that container path to the
existing credential reader. Keep the host file outside the repository, restrict
its permissions, and ensure the API container user can read it. A missing source
path is not created automatically. Selecting the overlay with an empty or unset
variable fails configuration validation. Configuration validation does not check
the token's validity or exercise the signing service.

The operator supplies the narrow signing-service credential and the trusted
`OSB_NATIVE_IDENTITY_SIGNING_URL` / `OSB_PLATFORM_COMMAND_SIGNING_URL` endpoints;
use HTTPS for authenticated signing. Token contents never belong in `.env`,
compose YAML, build arguments or image layers. This overlay changes only credential
delivery: it does not enable identity, command, review or production features.
If rotation replaces the host file itself, recreate the API container with the
same overlay so its file mount follows the replacement.

### Estate host

The estate host runs this stack from `/opt/accuratrial/OpenSourceBuilder` with three
compose files, the signing overlay last:

```sh
docker compose --env-file .env.production -f compose.yaml   -f compose.production.yaml -f compose.production-signing.yml up -d --no-build
```

`compose.production-signing.yml` sets the production posture for the three API
services, whatever `.env.production` says. It sets `DEPLOYMENT_ENVIRONMENT=production`,
`MAPPING_AUTHORITY_MODE=enforced`, OAuth with RBAC and delegated claims, and turns
the native-identity and platform-command prototypes off. For the main API it also
turns on review-workspace identity and sends both signing URLs to the host's
production signing service. It mounts the OSB package token and CA bundle read-only
from `/etc/accuratrial-production-signing`. The file holds paths only, and the token
stays on the host. Command Center's release leg (`scripts/deploy/legs/osb.mjs`)
refuses to deploy without this file and checks the posture it sets. On this host it
takes the place of `compose.signing.yaml`, which mounts the token at a different path.

The release leg builds the images and pins them in `.env.production`. It compares
the host's three compose files with these and names each difference, but copies
them only when the release states it (`osb_install_compose`, off by default). Until
then a change here does not reach the host. Two network facts are not visible in
these files:

- The Intelligence Layer's api and worker join `opensourcebuilder_default`, so the
  name `api` resolves to both APIs on this network. Address this API by container
  name (`opensourcebuilder-api-1`), as the frontend proxy does.
- The release leg attaches `opensourcebuilder-api-1` to `accuratrial-edc_edc_private`
  with `docker network connect` after every recreate. Nothing in this API calls the
  EDC; the release tool's own reachability checks use the attachment. A recreate
  without the leg loses it.

Host versus git on 2026-12-23 (merged configuration of the three files):

- Switches the API here passes on and the host does not: `JOB_STALE_AFTER_SECONDS`,
  `MAX_PACKAGE_FILE_BYTES`, `OIDC_ALLOWED_ROLES`, `OSB_GOVERNED_CANDIDATES_ENABLED`,
  `OSB_NATIVE_REGIMEN_WRITES_ENABLED`, `OSB_PLATFORM_ARTIFACT_REGION`,
  `OSB_PLATFORM_ARTIFACT_SIGNING_URL`, `OSB_PLATFORM_PRODUCER_VERSION`,
  `PLATFORM_DOMAIN_AUDIT_MODE`, `PLATFORM_REGION`, `STAGING_BATCH_SIZE`, the three
  `STANDARDS_IMPORT_*` and `UVICORN_H11_MAX_INCOMPLETE_EVENT_SIZE`. None is set in
  the host's `.env.production`, so the code defaults apply.
- `API_BASE_URL` of the extensions API does not arrive either. Its default here
  names `api`, which is two APIs on this network: set it by container name (see
  `.env.production.example`) before the files are copied.
- Only on the host: `EDC_BASE_URL`, `EDC_API_KEY` and `ALLOW_UNSAFE_LEGACY_EDC_SEND`,
  which no code reads any more, and three signing URLs on the consumer and
  extensions APIs, whose features are off there.
- Also new here: the loopback API port (5003), the database's stop grace period,
  its `/logs` volume and the `IF NOT EXISTS` seed initializer, and a frontend that
  no longer waits on optional services. The database takes its part only when its
  container is recreated. The volume `studybuilder_database` and the network
  `opensourcebuilder_default` keep their names.

### Running the full stack in Docker

The root `compose.yaml` runs the whole solution (database, the three API apps,
frontend, documentation portal, NeoDash). Its topology is the fork's: the named
volumes `studybuilder_database` and `studybuilder_database_logs`, the published
loopback ports and the authentication defaults are unchanged from 2.9, and only
the build contexts follow the 2.10 directory names. Upstream's single-port
`gateway` service is opt-in (`docker compose --profile gateway up -d`, then
`http://localhost:8080`); it carries no authentication and is never part of the
platform deployment.

The seeded database image is built from `db/Dockerfile`:

- It pins the seed tarball, the runtime image and the APOC plugin to one Neo4j
  release through `NEO4J_VERSION_PINNED` (default `2026.11.0`). Do not replace
  the runtime image with a floating `neo4j:enterprise` tag: Neo4j cannot open a
  store created by a newer kernel.
- The build needs a Neo4j password for its own seeding run, passed as a BuildKit
  secret: `NEO4J_MDR_AUTH_PASSWORD=<any build password> docker compose build database`.
  The seeded backup holds only the `mdrdb` user database, so the runtime
  password (`NEO4J_PASSWORD`) is independent of it.
- The default seed includes the two curated CDISC example studies and not the
  large `DummyStudy` fixture set. Opt in with `INCLUDE_DUMMY_STUDIES=true`.
- The seed build defaults to a bounded 1/3 GiB heap and 1 GiB page cache so it
  completes in an 8 GiB Docker VM; raise `NEO4J_BUILD_HEAP_INITIAL`,
  `NEO4J_BUILD_HEAP_MAX` and `NEO4J_BUILD_PAGECACHE` on a larger builder.

`docker compose down --remove-orphans` leaves no anonymous volume behind;
`node --test scripts/compose-volume-coverage.test.mjs` checks that every VOLUME
an image declares is covered in every compose file of this repository.

### Fork schema migrations

The fork's own migrations run in a separate series,
`db_schema_migration/migrations/migration_accuratrial_001` … `_012`, so they
never collide with upstream's numbering (`_001` … `_009` were `migration_024` …
`_032` before upstream 2.10 shipped its own `migration_024`). See
[`migration_overview_accuratrial_001.md`](db_schema_migration/migrations/migration_overview_accuratrial_001.md).

`_010` adds the sponsor ODM datatype `text` to CODMDT, which new governed `text`
items need. Items stored as `text` before 2.10 become `string` in upstream's
`migration_024`
([`migration_overview_accuratrial_010.md`](db_schema_migration/migrations/migration_overview_accuratrial_010.md)).
`_011` and `_012` only add lookup indexes, for arm lifecycle events and for control
pools and adaptation references.

### Line endings on Windows

The repository `.gitattributes` forces Unix line endings for shell and AWK
scripts used inside Linux containers, and pins the normative platform schema
bytes the Command Center registry hashes. A fresh checkout needs no global Git
configuration.

### Upstream behaviour the fork changes

These are changes inside upstream OpenStudyBuilder code, not fork-only
additions. An upstream merge must keep them.

- **SDTM CT selection detection.** Upstream decides whether a study standard
  version selects an SDTM CT package by the package UID containing the catalogue
  name (`settings.sdtm_ct_catalogue_name in ct_package_uid`). A package of the
  SDTM CT catalogue named otherwise was missed: lock added a second, automatic
  SDTM CT selection, and that locked version's USDM export was refused with
  `USDM_CT_PACKAGE_SELECTION_AMBIGUOUS`. The fork decides by the package's own
  catalogue through one helper, `is_sdtm_ct_package` (with
  `CTPackageRepository.find_catalogue_name`) in
  `api/clinical_mdr_api/domain_repositories/controlled_terminologies/ct_package_repository.py`,
  and keeps the name convention only when the catalogue is unknown. Packages
  named by the convention behave exactly as upstream. The five call sites, all
  on the helper:
  1. `StudyService._extract_terms_at_date`
     (`api/clinical_mdr_api/services/studies/study.py`);
  2. `StudyService.lock`, the check before the automatic SDTM CT selection;
  3. `StudyService.lock`, the "has to be selected before Study is locked" check;
  4. `StudyService.unlock`, removal of the automatic selection;
  5. `StudySelectionMixin._extract_study_standards_effective_date`
     (`api/clinical_mdr_api/services/studies/study_selection_base.py`).

  Tests: `api/clinical_mdr_api/tests/unit/domain_repositories/test_sdtm_ct_package.py`
  and the native `api/clinical_mdr_api/tests/integration/services/test_sdtm_ct_selection_neo4j.py`.

## Prerequisites

Install these once, before setting up any component.

| Tool | Version | Needed by |
|---|---|---|
| [Docker](https://docs.docker.com/engine/install/) | any recent | `db`, full-stack runs |
| Python | 3.14 | `api`, `db`, `db_schema_migration`, `import_standards`, `import_sponsor_data`, `export`, `osb_auth`, `verifications`, `load_tests` |
| [uv](https://docs.astral.sh/uv/) | latest | every Python component |
| Node.js | 20 | `frontend`, `documentation_portal`, `system_tests` |

Notes:

- On Windows, run the shell scripts under WSL/WSL2, or run a Neo4j Desktop
  database and point the environment variables at it.
- Verify your user is in the `docker` group before starting.
- Every Python component is a separate uv project with its own
  `pyproject.toml` + `uv.lock`, and runs its scripts via `uv run poe <script>`
  (poethepoet) — see [`load_tests/README.md`](load_tests/README.md) and
  [`api/README.md`](api/README.md) for the two components this pattern was
  first adopted in.
  Install its dependencies from inside that directory, not from the repo root.

## Local development setup

Each Python component follows the same three steps. Run them from inside the
component directory.

```sh
cd <component>
uv sync --group dev            # install dependencies
cp .env.example .env           # then edit the values
uv run poe <script>            # see the component README for its scripts
```

### Shortcuts from the repo root

A root `pyproject.toml` defines [poe](https://poethepoet.natn.io/) tasks that forward to
`api/` and `frontend/`. It needs only uv, which you already need; run `uv run poe` to list them.

```sh
uv run poe install                              # uv sync (api) + npm install (frontend)
uv run poe dev                                  # api + frontend dev servers together
uv run poe dev --api-port 8001 --fe-port 5174   # custom ports; frontend is pointed at the API port
uv run poe api dev --port 8001                  # any api poe task: uv run poe api <task> [args]
uv run poe api testunit
uv run poe api test path/to/test.py::test_name
uv run poe fe dev -- --port 5174                # any npm script: uv run poe fe <script> [-- args]
uv run poe fe lint
uv run poe fe test:smoke                        # scripts containing ':' work as-is
```

Extra arguments are passed through to the underlying task. For `fe`, put them after `--`.

To drop the `uv run` prefix, install poe once as a global uv tool:

```sh
uv tool install poethepoet
poe dev                  # same as: uv run poe dev
poe api testunit
poe fe lint
```

### Environment files

Each component reads its own environment file; there is no shared one at the repo root.
Copy the template to `.env` inside the component directory and edit the values:

```sh
cd <component>
cp .env.example .env           # api: cp .env.example .env
```

`.env` files are git-ignored, so local credentials are not committed. The templates document every variable with its default or a placeholder.

| Component | Environment file |
|---|---|
| `api` | `.env.example` |
| `frontend` | `.env.example` |
| `db_schema_migration` | `.env.example` |
| `verifications` | `.env.example` |
| `import_sponsor_data` | `.env.import` |
| `db` | `.env.example` |
| `import_standards` | `.env.example` |
| `export` | `.env.example` |
| `load_tests` | `.env.example` |

### Node components

Node components use npm, not yarn:

```sh
cd <component>
npm ci
```

`system_tests/` is the exception: it has no top-level `package.json`. Its two
suites, `ui-tests/` and `neodash-test/`, are separate npm projects — run
`npm ci` from inside a suite directory.

## Start the Neo4j database

Every backend component talks to the same Neo4j instance. Start it once.

```sh
cd db
# create .env — see db/README.md for the full variable list
./create_neo4j_local.sh
uv sync --group dev
uv run poe init_neo4j
```

The script has no port defaults of its own — it reads them from the `.env` you
create. The values `db/README.md` documents for a local Docker setup:

| Port | Purpose |
|---|---|
| 5074 | Neo4j Browser (HTTP) |
| 5078 | Bolt |

If you run Neo4j Desktop instead, the defaults are 7474 (HTTP) and 7687
(Bolt); set `NEO4J_MDR_HTTP_PORT` and `NEO4J_MDR_BOLT_PORT` accordingly.

Full detail, including how the init script handles clearing and backing up an
existing database: [`db/README.md`](db/README.md).

## Populate the database

The steps below are order-dependent. Each one assumes the previous has
completed.

1. **Initialise the schema** — [`db/`](db/README.md). Creates constraints and
   indexes on an empty database.
2. **Import CDISC standards** — [`import_standards/`](import_standards/README.md).
   Writes directly to Neo4j; the API does not need to be running.
3. **Start the API** — [`api/`](api/README.md). `uv run poe dev` serves on
   port 8000. `NEO4J_DSN` in `api/.env` must carry the Bolt port from step 1:
   the shipped `.env.example` has `7687`, the Docker setup above uses `5078`.
4. **Import sponsor data** — [`import_sponsor_data/`](import_sponsor_data/README.md).
   Imports through the API, so step 3 must be running.

Once the database is populated, start the frontend:

```sh
cd frontend
npm ci
npm run dev        # http://localhost:5173
```

## Running the full stack in Docker

This fork keeps a root `compose.yaml` for the whole solution; see
[Running the full stack in Docker](#running-the-full-stack-in-docker-1) under
*AccuraTrial fork*. Individual components also ship their own `compose.yaml`,
used by their build pipelines — `api/`, `frontend/`, `documentation_portal/`,
`db_schema_migration/`, `export/`, `import_standards/` and `import_sponsor_data/`.

## Component documentation

| Component | README |
|---|---|
| API | [`api/README.md`](api/README.md) |
| API extensions | [`api/extensions/README.md`](api/extensions/README.md) |
| Frontend | [`frontend/README.md`](frontend/README.md) |
| Database | [`db/README.md`](db/README.md) |
| Schema migrations | [`db_schema_migration/README.md`](db_schema_migration/README.md) |
| CDISC standards import | [`import_standards/README.md`](import_standards/README.md) |
| Sponsor data import | [`import_sponsor_data/README.md`](import_sponsor_data/README.md) |
| Export | [`export/README.md`](export/README.md) |
| Shared API client and login | [`osb_auth/README.md`](osb_auth/README.md) |
| Documentation portal | [`documentation_portal/README.md`](documentation_portal/README.md) |
| System tests | [`system_tests/README.md`](system_tests/README.md) |
| Verifications | [`verifications/README.md`](verifications/README.md) |
| Load tests | [`load_tests/README.md`](load_tests/README.md) |

## Tests and quality gates

Each component defines its own scripts. Check the component's `pyproject.toml`
`[tool.poe.tasks]` block or `package.json` `scripts` object rather than
guessing.

The most-used ones:

```sh
cd api
uv run poe testunit          # unit tests
uv run poe testint           # integration tests, needs Neo4j
uv run poe lint              # ruff
uv run poe mypy
uv run poe format            # isort then black
uv run poe openapi           # regenerate openapi.json after route changes

cd frontend
npm run lint
npm run test:smoke
```

### Pre-commit hooks

One repo-wide `.pre-commit-config.yaml` covers `api`, `frontend`,
`db_schema_migration`, `verifications` and `import_sponsor_data`. Install once
from the repository root:

```sh
pre-commit install
```

Each hook only runs for files under its component and executes inside it via
`_tools/hooks/run_in.py`, using the component's own tools (`uv sync --group dev`
or `npm install` first). `api` runs isort, black, ruff, mypy and the
`openapi.json` freshness check; `frontend` runs prettier and eslint; the other
Python components run isort, black and ruff. For AI agents,
`.claude/settings.json` runs `_tools/hooks/` during a session: it formats edited
files and blocks hand-edits to generated files (`openapi.json`, lockfiles).

Continuous integration is defined in [`.github/workflows/`](.github/workflows).
`pr-required-checks.yml` detects which paths a pull request touches and
dispatches the matching per-component workflow.

## Security

See [`SECURITY.md`](SECURITY.md).

Licence and contribution terms are per component: where a component directory
contains a `LICENSE.md` or `CONTRIBUTING.md`, that file governs the component.

## AI-agent skills

This repository includes AI-agent skills for common development and review
workflows. Every skill is prefixed `osb-`; invoke one in a supported AI-agent
chat by entering its name, for example `/osb-summarize-pr`.

| Skill | Use it for |
|---|---|
| `/osb-develop-main-api` | Implement or change endpoints in the main Clinical MDR API. |
| `/osb-develop-consumer-api` | Implement or change Consumer API endpoints, flagging changes that break external consumers. |
| `/osb-develop-extensions-api` | Implement or change Extensions API endpoints. |
| `/osb-develop-frontend` | Implement or change the OpenStudyBuilder Vue frontend. |
| `/osb-review-api` | Review API branch changes against `origin/main`. |
| `/osb-review-frontend` | Review frontend branch changes against `origin/main`. |
| `/osb-summarize-pr` | Create one PR description covering all changed components. |
| `/osb-create-pr` | Open a PR for the current branch, filling the repo's PR template. |
| `/osb-summarize-pr-api` | Create a detailed PR description for changes under `api/`. |
| `/osb-summarize-pr-frontend` | Create a detailed PR description for changes under `frontend/`. |
| `/osb-neodash-ai-documentation` | Create NeoDash report documentation with annotated screenshots. |
| `/osb-app-ai-documentation` | Draft User Guide content for the OSB web application with annotated, masked screenshots. |
| `/osb-ci-job-chart` | Chart per-job CI timings for one run, or a baseline beside a new run, to show the effect of a CI change. |

Skill and subagent definitions live in `.claude/skills/` and `.claude/agents/`
at the repository root, so every command is available whichever component you
are working in. Two directories under `.claude/skills/` are deliberately
**not** prefixed — `branch-change-detection` and `logging-standards-helper` are
internal helpers that other skills and agents reference by name, and they are
not invokable as commands. Component-specific coding conventions are in
`api/.claude/rules/` and `frontend/.claude/rules/`.