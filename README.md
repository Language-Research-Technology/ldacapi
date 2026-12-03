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
  rebuilt at any time (see
  [Indexing](https://huexolotl.crate-works.org/operate/indexing/)).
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

| Script                                                   | Does                                                                                       |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `pnpm dev`                                               | Run the API and the worker, restarting on changes, and rebuild the admin pages' stylesheet |
| `pnpm build`                                             | Build the admin pages' stylesheet (run before deploying)                                   |
| `pnpm test`                                              | Run the tests (needs `docker compose up`)                                                  |
| `pnpm lint`                                              | Biome, Knip and TypeScript                                                                 |
| `pnpm bootstrap`                                         | `db:deploy` and `crates:import --mode sync` in one go                                      |
| `pnpm ocfl:init`                                         | Create an empty OCFL repository                                                            |
| `pnpm crates:import --mode sync\|add [--no-index] [dir]` | Import crates (default `test-data`) and index them                                         |
| `pnpm index [--force]`                                   | Index every crate that has changed, or with `--force` every crate                          |
| `pnpm worker`                                            | Run index jobs as they are asked for                                                       |
| `pnpm generate-keys`                                     | Print new `OIDC_SIGNING_KEYS` and `OIDC_COOKIE_KEYS` for `.env`                            |
| `pnpm db:migrate`                                        | Create and apply a migration after a schema change                                         |
| `pnpm db:deploy`                                         | Apply pending migrations                                                                   |
| `pnpm db:reset`                                          | Drop and recreate the dev database                                                         |
| `pnpm db:console`                                        | Open `psql` on the dev database                                                            |

[Commands](https://huexolotl.crate-works.org/reference/commands/) has the options of those an operator runs.

## Test data

Each folder in `test-data/` is one RO-Crate. `pnpm bootstrap` imports them into the
OCFL repository at `storage/ocfl` (gitignored) with `--mode sync`, and re-running it only adds a
new OCFL version for crates that changed. It then indexes the crates it
imported.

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

To run that image on a dev deployment, change the `image` tag of the API and
the worker in `compose.yaml` from `main` to the branch's tag, and follow the
[upgrade steps](https://huexolotl.crate-works.org/operate/upgrades-and-backups/#upgrade).
Migrations the branch adds stay applied after you switch back to `main`; if the
branch changes them before merging, restore the database from the backup.

## Production with Docker Compose

The site covers
[installing with Docker Compose](https://huexolotl.crate-works.org/install/docker-compose/),
from `deploy/`.

OpenSearch is pinned to an exact version in both `deploy/compose.yaml` and the
development `docker-compose.yml`, so bump the two together.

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
