import { defineConfig } from 'drizzle-kit'

// Platform (control-plane) database: companies, super admins. Only `generate` is used with this config —
// migrations are applied by the API at start-up (src/platform/migrate.ts), together with every company database.
export default defineConfig({
  schema: './src/platform/schema.ts',
  out: './drizzle-platform',
  dialect: 'postgresql',
  strict: true,
  verbose: true,
})
