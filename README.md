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

To run your own, read the documentation at <https://huexolotl.crate-works.org>:

- [What huexolotl is](https://huexolotl.crate-works.org/introduction/what-is-huexolotl/)
- [Preparing your crates](https://huexolotl.crate-works.org/introduction/preparing-your-crates/)
- [Installing it](https://huexolotl.crate-works.org/install/docker-compose/)
- [Upgrading it](https://huexolotl.crate-works.org/operate/upgrades-and-backups/)

The rest of this README is for working on the code.

## How it fits together

The API's routes (entities, files, search, RO-Crate metadata) come from
[arocapi](https://arocapi.crate-works.org/), which `src/app.ts` mounts as a Fastify
plugin under `/api`. huexolotl tells it where crates are stored, what to search and
who may read what, and adds indexing, sign-in and the admin pages:

| Code                                      | Does                                                                             |
| ----------------------------------------- | -------------------------------------------------------------------------------- |
| `src/repository/`, `src/crates-import.ts` | Keep crates in the OCFL repository, and import them into it                      |
| `src/index-queue/`                        | Queues index jobs in Postgres for the admin pages and the scripts                |
| `src/worker.ts`, `src/indexer/`           | Run those jobs, building the database index and the search index from the crates |
| `src/search-backend.ts`                   | Declares the search fields and facets                                            |
| `src/auth.ts`, `src/access/`              | Check a user's licences, in REMS unless a licence is open                        |
| `src/oidc/`                               | Our own OIDC provider, which signs users in at an upstream provider              |
| `src/admin/`                              | The admin pages, rendered on the server                                          |
| `src/oni.ts`                              | Adds what Oni needs to each entity, such as its aggregates                       |
| `src/configuration.ts`                    | Reads and checks the environment variables                                       |

[GLOSSARY.md](GLOSSARY.md) defines the terms, and `docs/adr/` has the decisions behind
the design.

## Getting started

You need Node.js 26 (26.13 or later), [pnpm](https://pnpm.io/) and Docker.

```sh
cp .env.example .env          # OPEN_LICENSES, which is required, and local sign-in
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

Settings are documented in
[Environment variables](https://huexolotl.crate-works.org/reference/environment-variables/).
These have other defaults in development:

| Variable                                | Default                                                     |
| --------------------------------------- | ----------------------------------------------------------- |
| `NODE_ENV`                              | `development`                                               |
| `DATABASE_URL`                          | `postgresql://huexolotl:huexolotl@localhost:5432/huexolotl` |
| `OPENSEARCH_URL`                        | `http://localhost:9200`                                     |
| `OCFL_ROOT`                             | `storage/ocfl`                                              |
| `HUEXOLOTL_HOST`                        | `localhost`                                                 |
| `LOG_LEVEL`                             | `debug`                                                     |
| `OIDC_ISSUER`                           | `http://localhost:8080`                                     |
| `OIDC_SIGNING_KEYS`, `OIDC_COOKIE_KEYS` | generated at each start                                     |
| `ADMIN_ORIGIN`                          | `http://admin.localhost:8080`                               |

To override one, set it in `.env`. The scripts and Prisma read `.env` too, and
variables that are already set win.

## Local sign-in

Docker Compose runs a fake upstream provider,
[mock-oauth2-server](https://github.com/navikt/mock-oauth2-server), at
`http://localhost:8090/default`, and `.env.example` is set up to use it.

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
`http://localhost:8025`.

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

## Admin pages' stylesheet

The admin pages are styled with [Tailwind](https://tailwindcss.com/), built by
`@tailwindcss/cli` from `src/admin/admin.css`, which scans the Eta templates in
`src/admin/views/`, into `src/admin/public/admin.css`. That file is not checked in: the
Docker image builds it, other deploys must run `pnpm build`, and `pnpm dev`
rebuilds it as you edit the templates.

## Docker images

To build huexolotl's image yourself, run `docker build -t huexolotl .`.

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

OpenSearch's, the Downloader's and versitygw's image versions are set in both
`docker-compose.yml` and `deploy/compose.yaml`; change each in both.

## Working on Oni

Docker Compose runs the published Oni image with `docker/oni/configuration.json`.
Edit that file and run `docker compose restart oni` to change what Oni shows.

To work on Oni's own code, run it from a checkout of
[crate-works/oni](https://github.com/crate-works/oni) with
`ONI_API_ENDPOINT=http://localhost:8080/api` in `.env.local-config.local` and
`pnpm dev:local`. See Oni's README for the details.

## Working on the documentation site

The site's source is in `website/`, its own pnpm project. Run `pnpm install` and
`pnpm dev` there to work on it. `pnpm build` also checks its internal links. Each push to
`main` publishes it.
