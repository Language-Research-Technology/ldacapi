# huexolotl

A ready-to-run server for the
[RO-Crate API](https://ro-crate-api.crate-works.org/), with
[Oni](https://github.com/crate-works/oni) as its web front end. It is
opinionated: crates live in [OCFL](https://ocfl.io/), search runs on OpenSearch,
and indexing, sign-in and admin pages are included.

It was built for the
[Language Data Commons of Australia](https://www.ldaca.edu.au/) (LDaCA), and
anyone can run it with collections that follow the
[LDaC metadata profile](https://w3id.org/ldac/profile). Collections and objects
that don't declare the profile aren't indexed. For other metadata, build on
[arocapi](https://github.com/crate-works/arocapi) instead.

The documentation is at <https://huexolotl.crate-works.org>. Start with
[What huexolotl is](https://huexolotl.crate-works.org/introduction/what-is-huexolotl/)
and [Preparing your crates](https://huexolotl.crate-works.org/introduction/preparing-your-crates/).
The rest is moving there from this README. The site's source is in `website/`,
its own pnpm project: run `pnpm install` and `pnpm dev` there to work on it.

## How it fits together

The API's routes (entities, files, search, RO-Crate metadata) come from
[arocapi](https://github.com/crate-works/arocapi), which huexolotl mounts as a
Fastify plugin under `/api` (`src/app.ts`). Its
[docs](https://arocapi.crate-works.org/) explain each part; huexolotl
configures them as follows:

- **Storage backend, Content half**: arocapi's
  [`OcflStorage`](https://arocapi.crate-works.org/configuration/storage/#ocflstorage)
  serves crate files from the OCFL repository.
- **Storage backend, Metadata half**: arocapi's
  [`EntityMetaMetadata`](https://arocapi.crate-works.org/configuration/storage/#entitymetametadata)
  serves each entity's virtual crate, built at index time and held in its
  database row ([ADR 0004](docs/adr/0004-entity-metadata-is-a-virtual-crate.md)).
- **Search backend**: arocapi's
  [`OpenSearchBackend`](https://arocapi.crate-works.org/configuration/search/#opensearchbackend),
  with the [fields](https://arocapi.crate-works.org/configuration/search/#fields)
  declared in `src/search-backend.ts`, where `entityType` filters on an
  entity's class URI and the "Record Type" facet, `recordType`, shows a
  readable label for it.
- **Visibility**: every entity is visible to everyone, through arocapi's
  all-visible [visibility filters](https://arocapi.crate-works.org/configuration/visibility/)
  ([ADR 0003](docs/adr/0003-every-entity-is-visible.md)).
- **Access**: arocapi's
  [`LicenceAccess`](https://arocapi.crate-works.org/configuration/access/#access),
  with the licences a user holds looked up in REMS
  ([licence checks against an external authority](https://arocapi.crate-works.org/strategies/access/#licence-checks-against-an-external-authority));
  see
  [Licences and access](https://huexolotl.crate-works.org/configure/licences/) (`src/auth.ts`).

huexolotl adds the rest of the server on top (terms as in [GLOSSARY.md](GLOSSARY.md)):

- **OCFL repository**: each crate is one [OCFL](https://ocfl.io/) object on
  disk, imported with `pnpm crates:import` (`src/repository/`).
- **Indexing**: `pnpm index`, `pnpm crates:import` and the admin pages ask for index jobs
  (`src/index-queue/`), and a worker (`src/worker.ts`) runs them, building the
  database index (the Entity and File rows arocapi reads) and the search index
  (one search document per entity) from the repository (`src/indexer/`). Jobs
  and each crate's index state are kept in Postgres. Both indexes can be
  rebuilt at any time (see [Indexing](#indexing)).
- **Collections**: an entity's `rootCollection` is the top collection it sits
  under, and is empty on a top collection
  ([membership](https://arocapi.crate-works.org/concepts/entities/#membership)).
  Indexing finds it by following `pcdm:memberOf` up through the parent crates in
  the repository, so a crate in a distributed collection gets the
  distributed collection's root whatever order the crates are indexed in. Its
  `subCollection`, the collection directly below the top collection, is found
  the same way, following the first parent; the top collection and
  anything directly under it have none. If a parent collection moves, reindex
  the crates under it: they keep the old `rootCollection` and `subCollection`
  until then.
- **Aggregates**: Oni shows each entity's counts of the collections, objects
  and files below it, and the languages, communication modes and media types
  at or below it. Each index job stores what its crate adds to every entity
  above its own, including collections in parent crates, and the API sums
  those per page (`src/oni.ts`), so a collection split across crates reads as
  one.
- **Sign-in**: the API is its own OIDC provider, signing users in at an
  upstream provider such as CILogon (`src/oidc/`,
  [ADR 0001](docs/adr/0001-own-oidc-provider.md)).
- **Admin pages**: server-rendered pages at `/admin/` on their own origin,
  where admins, who sign in through our own OIDC provider, see and rebuild or
  delete indexes (`src/admin/`,
  [ADR 0002](docs/adr/0002-server-rendered-admin-pages.md)).

The ADRs linked here are huexolotl's own, in `docs/adr/`, not arocapi's.

## Getting started

You need Node.js 26 (26.13 or later), [pnpm](https://pnpm.io/) and Docker.

```sh
pnpm install
docker compose up -d --wait   # Postgres, OpenSearch, Oni and a fake upstream provider
pnpm bootstrap                # migrate the database, import test-data into OCFL and index it
pnpm dev
```

| Service    | URL                                                         |
| ---------- | ----------------------------------------------------------- |
| API        | <http://localhost:8080/api>                                 |
| Oni        | <http://localhost:3000>                                     |
| Admin      | <http://admin.localhost:8080/admin/>                        |
| OpenSearch | <http://localhost:9200>                                     |
| Upstream   | <http://localhost:8090/default>                             |
| Postgres   | `postgresql://huexolotl:huexolotl@localhost:5432/huexolotl` |

Copy `.env.example` to `.env` before starting the API: it sets
`OPEN_LICENSES`, which is required, and turns sign-in on (see
[Local sign-in](#local-sign-in)). To override a
[default](https://huexolotl.crate-works.org/reference/environment-variables/#outside-production),
set it in `.env`. The scripts and Prisma read `.env` too, and variables that are
already set win. `src/configuration.ts` validates them at startup.

## Scripts

| Script                                                   | Does                                                                                                                                                                                                                                                        |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                                               | Run the API and the worker, restarting on changes, and rebuild the admin pages' stylesheet                                                                                                                                                                  |
| `pnpm build`                                             | Build the admin pages' stylesheet (run before deploying)                                                                                                                                                                                                    |
| `pnpm test`                                              | Run the tests (needs `docker compose up`)                                                                                                                                                                                                                   |
| `pnpm lint`                                              | Biome, Knip and TypeScript                                                                                                                                                                                                                                  |
| `pnpm bootstrap`                                         | `db:deploy` and `crates:import --mode sync` in one go                                                                                                                                                                                                       |
| `pnpm ocfl:init`                                         | Create an empty OCFL repository at `OCFL_ROOT`, unless one exists already                                                                                                                                                                                   |
| `pnpm crates:import --mode sync\|add [--no-index] [dir]` | Import every crate at or below `dir` (default `test-data`) into the OCFL repository (see [Importing crates](#importing-crates)), then index each crate imported (unless `--no-index`), waiting for those jobs and summarising them; fails if any crate does |
| `pnpm index [--force]`                                   | Index every crate whose head version isn't indexed (`--force`: every crate), and delete the indexes of crates gone from the repository, then run the queue until those jobs are finished, summarising them; fails if any crate does                         |
| `pnpm worker`                                            | Run index jobs as they are asked for                                                                                                                                                                                                                        |
| `pnpm generate-keys`                                     | Print new `OIDC_SIGNING_KEYS` and `OIDC_COOKIE_KEYS` for `.env`                                                                                                                                                                                             |
| `pnpm db:migrate`                                        | Create and apply a migration after a schema change                                                                                                                                                                                                          |
| `pnpm db:deploy`                                         | Apply pending migrations                                                                                                                                                                                                                                    |
| `pnpm db:reset`                                          | Drop and recreate the dev database                                                                                                                                                                                                                          |
| `pnpm db:console`                                        | Open `psql` on the dev database                                                                                                                                                                                                                             |

## Test data

Each folder in `test-data/` is one RO-Crate. `pnpm bootstrap` imports them into the
OCFL repository at `storage/ocfl` (gitignored) with `--mode sync`, and re-running it only adds a
new OCFL version for crates that changed. It then indexes the crates it
imported.

### Importing crates

`pnpm crates:import` finds crates by walking `dir` and every folder below it
(ADR 0008):

- Every folder holding `ro-crate-metadata.json` is one crate, `dir` itself
  included, at any depth. A crate's OCFL object leaves out the folders of
  crates below it, so a collection's folder can hold its members' folders.
  Folders between them that aren't crates stay part of the crate above.
- Anything whose name starts with `.` is left out, between crates and inside
  them. `.DS_Store`, `._*`, `.Spotlight-V100`, `.Trashes` and `.fseventsd` are
  left out silently; anything else, such as `.git`, with a warning naming it.
- Symlinks are never followed: each is left out with a warning.
- A folder outside any crate that leads to no crate gets a warning (only the
  highest such folder), as does a `dir` holding no crate at all. Warnings
  don't fail the import.
- A folder that can't be read, a crate whose metadata can't be read, a crate
  whose root `@id` isn't an absolute IRI (such as `./`, which means it has no
  id of its own), and folders whose crates share a root `@id` are all skipped.
  The rest still import, and the import fails at the end.

`--mode` is required:

- `sync` makes each crate's new OCFL version hold exactly what its folder
  holds.
- `add` adds and replaces files from each folder and removes none, for a
  directory of new or changed files.

Either way, a crate whose folder hasn't changed gets no new version, every
earlier version is kept, and no crate is deleted.

To index an OCFL repository that already holds crates, in place, point
`OCFL_ROOT` at it and run `pnpm index`: it lists every crate in the repository
and indexes each one.

## Indexing

Indexing runs in the worker (`pnpm worker`; `node src/worker.ts` in the
image), never in the API. The admin pages, `pnpm index` and
`pnpm crates:import` only ask for index jobs, which wait in a queue in
Postgres. Each job is for one crate: "a crate and those under it" and "every
crate" become one job per crate. Deleting every index is one job with no
crate.

### The worker

- It runs one job at a time. A job reads its crate from the repository, writes
  its database index (crate links, and Entity and File rows), then its search
  index, then its share of Oni's aggregates, then records the crate's indexed
  version.
- Index skips a crate whose indexed version is its head version. Reindex
  deletes and rebuilds it whatever its version.
- Indexing a crate gone from the repository deletes its indexes and its record,
  and succeeds; the record stays, not indexed, if another job for the crate
  has been asked for meanwhile.
- Any error in a crate fails its job at once, and nothing in it is skipped, so
  an indexed version always means the whole crate is indexed: an entity whose
  row can't be written fails it, as does a document search refuses. The failed
  job records the error's message, its stage (reading the crate, deriving,
  database index, search index or aggregates), the entity or file it was on,
  when, and which attempt; the stack trace goes only to the log, with the job
  id. Nothing retries it: fix the crate, then ask again. Indexing and deleting
  are both safe to repeat.
- A file the crate describes but doesn't hold is indexed and searchable, with
  no content to preview or download (404), and one warning per crate counts
  them. A held file that can't be read fails the job.
- It never forces a search refresh, so new documents become searchable at
  OpenSearch's next periodic refresh, within a second by default.
- It writes a heartbeat to Postgres every 30 seconds, saving with it the
  running job's stage and how much of it is done, of how much; that write is
  the only one progress costs. The admin pages show "No worker running" when
  no worker has written one for 5 minutes.
- It logs a line when a job starts (job id, crate id, kind, attempt), when it
  finishes (duration, version, entity and file counts) and when it fails
  (crate id, job id, stage, stack trace). At `LOG_LEVEL=debug` it also logs
  each entity it indexes, each file whose text it reads, and each crate
  skipped as already indexed.
- On SIGTERM or SIGINT it stops once the step the running job is on ends, puts
  that job back in the queue, as if never tried, and exits. If Postgres can't
  be reached then, it exits anyway, leaving the job to be recovered as a dead
  worker's.
- A worker silent for 5 minutes is dead. The next worker or `pnpm index` to
  look for work puts its job back in the queue, to run again; a job whose
  worker dies on three attempts fails. A worker wrongly judged dead stops its
  job when its next heartbeat finds another worker holds it, and writes
  nothing more.
- A crate whose root id isn't the id of the OCFL object holding it fails at
  deriving.
- If Postgres or OpenSearch can't be reached, it logs that it has paused, puts
  its job back in the queue, and tries again every 5 seconds, carrying on once
  both answer.
- `pnpm index` and `pnpm crates:import` work the queue as a worker does, and
  write the same log lines, until no job is waiting and every job they asked
  for has finished, whichever worker ran it. Then they log how many of the
  crates they asked for were indexed, skipped, deleted and failed, and each
  failure with its error, read from Postgres, and exit non-zero if any
  failed.

### Index states

The admin pages' crates page shows one state per crate, and counts the crates
in each state at the top:

| State       | When                                                | Shows                                                                                                                                         |
| ----------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| not indexed | it has no indexes                                   |                                                                                                                                               |
| queued      | an index or reindex job waits                       |                                                                                                                                               |
| indexing    | an index or reindex job is running                  | its stage, how much of it is done as of the last heartbeat, and when it started: "search index, 12,000 of 30,000, since 2026-11-17 10:42 UTC" |
| deleting    | a delete job waits or runs, or deleting every index |                                                                                                                                               |
| indexed     | its last job succeeded                              | version, when, entities and files                                                                                                             |
| failed      | its last job failed                                 | the error, its stage, the entity or file it was on, when, and which attempt                                                                   |

A waiting or running job comes first, then a failed one, then what the last
successful job recorded. A crate is listed once a job has been asked for it,
so "Index all" lists every crate in the repository.

### Shared entities and clashes

A crate link records each entity a crate contains; it is the only record of an
entity's crates. A crate's entity and file counts are its links, so an entity
two crates contain counts in both.

- **People, organisations and software** are shared entities: any number of
  crates may describe the same one (one absolute IRI, such as an ORCID). Each
  crate's link keeps its own copy, and the row and search document are wholly
  one crate's copy: a crate whose metadata licence is open first, then the
  lowest crate id. Copies are never merged, and indexing the crates in any
  order gives the same rows. A person a crate mentions without the LDaC
  profile has no link to it.
- **Deleting a crate**, or reindexing it once it no longer contains an entity,
  removes its links, then the entities no crate links to. A shared entity whose
  winning crate goes becomes the next crate's copy, from the copy kept on its
  link, without reading the repository.
- **A clash** fails the job: a crate describing a collection, object or file
  another crate already holds, or an id another crate describes as a different
  kind of entity. The error names the entity and both crates, and the crate
  holding it keeps its row. The failed crate shows as failed until its data is
  fixed.
- **A copy of a collection above the crate** (its parent, its parent's parent,
  and so on, found through `pcdm:memberOf` in the repository) isn't a clash. The
  crate's copy is left out, with a warning naming it, and the collection's own
  crate holds it, whatever order the crates are indexed in
  ([ADR 0009](docs/adr/0009-a-copy-of-an-ancestor-collection-is-left-out.md)).

### More than one worker

Workers share the queue: each claims the oldest waiting job that no other
worker holds, and two jobs for one crate never run at once. Deleting every
index waits for the running jobs to finish and runs alone. To run more, start
more workers against the same database, search index and repository, such as
`docker compose up -d --scale worker=3` in [production](#production-with-docker-compose).
Each worker holds one crate's metadata in memory at a time, and remembers
each crate's parent collection and name, so a parent crate is read once
rather than once per crate under it. Node sets its heap limit from the
machine's memory (about 2 GB on an 8 GB host); to set it yourself, give the
worker `NODE_OPTIONS=--max-old-space-size=<MB>`.

### Known limits

- There's no rebuild without a gap: "Reindex all" runs with the API up, so a
  crate drops out of the API while its job runs.
- A change to the search fields needs a maintenance window: delete the search
  index and index every crate again (see [Running it](#running-it)). Labelled
  facets and the Sub-Collection facet are such changes (see
  [Labelled facets](#labelled-facets)).
- Only the first 1,000,000 bytes of a `text/*` file are searchable; a file cut
  short is logged.
- Only an entity's earliest `dateCreated` is indexed, so a date filter or sort
  on it matches that date alone.
- A changed parent crate leaves the crates under it stale (their
  `rootCollection` and `subCollection`, and what they add to the aggregates of
  the collections above them) until they are reindexed. A renamed top
  collection or sub-collection keeps its old name as the Collection or
  Sub-Collection facet's label for the crates under it until then.
- Entities' `Public` and `AuthorizationByApplication` labels, and which crate's
  copy of a shared entity wins, lag a change to `OPEN_LICENSES` until their
  crates are reindexed.
- Which of two clashing crates holds a collection, object or file depends on
  which was indexed first; the other fails on every run until the data is
  fixed.
- Reindexing the crate whose copy of a shared entity wins briefly shows the
  next crate's copy while its job runs.
- A crate put in the repository by another tool isn't listed on the admin pages
  until "Index all" runs.
- A crate too large for node's heap stops the process running its job; after
  three tries the job fails with "Its worker died on each of 3 attempts".
  Raise the limit with `NODE_OPTIONS=--max-old-space-size=<MB>` to index it.

## Local sign-in

Docker Compose runs a fake upstream provider,
[mock-oauth2-server](https://github.com/navikt/mock-oauth2-server), at
`http://localhost:8090/default`, and `.env.example` is set up to use it:

```sh
cp .env.example .env
pnpm dev
```

Sign in through Oni or the admin pages, and the fake provider asks for a
username. Type any; it becomes your `sub`, with `name` the same and `email`
`<username>@example.com`. Sign in as `admin` to use the admin pages, or add your
username to `ADMIN_USERS` in `.env`. Anyone else sees "Not an admin".

Unless you set signing and cookie keys, each restart of `pnpm dev` signs you
out. Run this once to keep you signed in:

```sh
pnpm generate-keys >> .env
```

To try the [Downloader](https://huexolotl.crate-works.org/configure/downloader/) against `pnpm dev`, run
`docker compose --profile downloader up -d` and open `http://localhost:7000`.
versitygw holds the zips, as in production, and
[Mailpit](https://mailpit.axllent.org/) catches the emails, at
`http://localhost:8025`. The Downloader's and versitygw's image versions are
set in both `docker-compose.yml` and `deploy/compose.yaml`; change each in both.

## Admin pages' stylesheet

The admin pages are styled with [Tailwind](https://tailwindcss.com/), built by
`@tailwindcss/cli` from `src/admin/admin.css`, which scans the Eta templates in
`src/admin/views/`, into `src/admin/public/admin.css`. That file is not checked in: the
Docker image builds it, other deploys must run `pnpm build`, and `pnpm dev`
rebuilds it as you edit the templates.

## Docker image

The site covers
[using the Docker image](https://huexolotl.crate-works.org/install/docker-image/).
To build it yourself, run `docker build -t huexolotl .`.

CI publishes the image to `ghcr.io/crate-works/huexolotl` on
every push to `main`, once lint, test and the image's smoke test pass. Pull
requests build and smoke-test the image without publishing it.

To try a branch before merging it, open **Actions → Build image → Run
workflow** and pick the branch. That skips lint and test but still runs the
smoke test, then publishes the image tagged with the branch name
(`debug/admin-users` becomes `debug-admin-users`) and `sha-<short>`. It won't
build `main`. Old branch tags stay until you delete them from the package's
page on GitHub.

## Production with Docker Compose

The site covers
[installing with Docker Compose](https://huexolotl.crate-works.org/install/docker-compose/),
from `deploy/`.

OpenSearch is pinned to an exact version in both `deploy/compose.yaml` and the
development `docker-compose.yml`, so bump the two together: its data directory
can be upgraded but not downgraded. If it won't start after an upgrade, stop
it, recreate its directory in `DATA_DIR`, owned by uid 1000, start it and
rebuild the indexes with `docker compose run --rm api pnpm index --force`.

### Running it

Import crates and index them with the API's image, mounting the directory of
crates read-only (`--mode add` instead adds to the crates without removing any
files; see [Importing crates](#importing-crates)):

```sh
docker compose run --rm -v /path/to/crates:/import:ro api pnpm crates:import --mode sync /import
```

To index a repository that already holds crates in place, run
`docker compose run --rm api pnpm index`.

The stack runs the API's `main` image. To upgrade, back up the database and
`OCFL_DIR`, then pull the new images, apply any new migrations and restart:

```sh
docker compose exec -T db pg_dump -U huexolotl -Fc huexolotl > huexolotl-$(date +%F).dump
docker compose pull
docker compose stop api worker
docker compose run --rm api pnpm db:deploy
docker compose up -d
```

`pnpm index --force` rebuilds both indexes of every crate, so run it when an upgrade
changes what they hold. If an upgrade changes the search fields, the worker,
`pnpm index` and `pnpm crates:import` stop with an error naming the changed
field, as they check the search index's mapping before running any job. Delete
the search index (named by `ENTITY_INDEX`, `entities` by default) first, then
rebuild and start again:

```sh
docker compose exec opensearch curl -sX DELETE localhost:9200/entities
docker compose run --rm api pnpm index --force
docker compose up -d
```

To run a branch's image (see [Docker image](#docker-image)) on a dev
deployment, change the API's `image` tag in `compose.yaml` from `main` to the
branch's tag and follow the upgrade steps above. Migrations the branch adds
stay applied after you switch back to `main`; if the branch changes them before
merging, restore the database from the backup.

To restore the database from a backup, stop the API and run
`docker compose exec -T db pg_restore -U huexolotl -d huexolotl --clean < huexolotl-<date>.dump`.

## Release notes

### Labelled facets

Facets for linked entities (Collection, Licence, Language, Communication Mode,
Linguistic Genre, Annotation Type) give the entity's id as each value and its
name as the label
([ADR 0011](docs/adr/0011-facet-values-are-ids-with-labels.md)), Member Of is a
filter rather than a facet, and basic search matches language names. A
Sub-Collection facet narrows a top collection to one of the collections
directly below it. This changes the search fields: delete the search index and
index every crate again after upgrading, as in
[The indexer redesign](#the-indexer-redesign). Set `DEFAULT_LICENSE_NAME`
wherever `DEFAULT_LICENSE` is set.

### The indexer redesign

Indexing moves out of the API into the worker, with its jobs and each crate's
index state in Postgres (see [Indexing](#indexing)). Rebuild both indexes
after upgrading: there's no upgrade path for the indexes, or the index state,
an earlier release built. Install on a new host as in
[Docker Compose on one host](https://huexolotl.crate-works.org/install/docker-compose/) where you can. To upgrade in place, follow the
upgrade steps in [Running it](#running-it), but delete the search index after
`pnpm db:deploy` and index every crate again:

```sh
docker compose exec opensearch curl -sX DELETE localhost:9200/entities
docker compose run --rm api pnpm index --force
docker compose up -d
```

The [known limits](#known-limits) apply from this release.

## Database

The schema is managed with Prisma migrations in `prisma/migrations`. arocapi
ships its models, linked in through the `prisma/arocapi` symlink (it resolves
once `pnpm install` has run). When an arocapi upgrade changes them, create a
migration named after the arocapi version:

```sh
pnpm db:migrate --name arocapi-<version>
```

## Tests

`pnpm test` needs Postgres and OpenSearch from `docker compose up`. Each run
creates its own database and search index, and drops them afterwards, so runs
never touch your dev data or each other.

## Working on Oni

Docker Compose runs the published Oni image with `docker/oni/configuration.json`.
Edit that file and run `docker compose restart oni` to change what Oni shows.

To work on Oni's own code, run it from a checkout of
[crate-works/oni](https://github.com/crate-works/oni) with
`ONI_API_ENDPOINT=http://localhost:8080/api` in `.env.local-config.local` and
`pnpm dev:local`. See Oni's README for the details.
