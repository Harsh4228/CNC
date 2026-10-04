# Database changes (Drizzle)

One workflow for everyone. The online database (Aiven) is shared, so schema changes only ever reach it through
migration files in `drizzle/` — never by hand and never with `db:push` (removed).

| Step | Command (from the repo root) | What it does |
|---|---|---|
| 1. Change the schema | edit `apps/api/src/db/schema/*.ts` | The TypeScript schema is the source of truth |
| 2. Create the migration | `bun run db:generate` | Writes `drizzle/00NN_<name>.sql` + snapshot from the difference |
| 3. Review it | open the new `.sql` file | Check it does what you meant (renames, data, indexes) |
| 4. Check | `bun run db:check` | Migration files and snapshots are consistent |
| 5. Apply | `bun run db:migrate` | Applies pending migrations to `DATABASE_URL` (one person / the deploy step) |
| 6. Commit | schema + `.sql` + `drizzle/meta/*` together | So teammates get the same history |

- **Pull before you generate.** If a teammate added migration `0014` and you also generate a `0014`, the journal
  conflicts — pull, delete your unapplied file, run `db:generate` again.
- **Never edit a migration that has been applied** to the shared database; add a new one instead.
- **Data changes** (backfills, renames that keep data) go into the generated `.sql` by hand, below the generated
  statements, written so they can run safely once.
- **Look at data:** `bun run db:studio` (works with Aiven: `DATABASE_CA_CERT` in `apps/api/.env`).
- **Hosted DB SSL:** `DATABASE_CA_CERT=certs/ca.pem` makes both the app and drizzle-kit verify the server.

Versions: drizzle-orm 0.45, drizzle-kit 0.31 (snapshot format 7). After pulling a change to these, run `bun install`.
