import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from '../db/schema'
import { env } from './env'
import { withSsl } from './dbSsl'

const client = postgres(env.DATABASE_URL, withSsl({
  max: 20,
  idle_timeout: 30,
  connect_timeout: 10,
}))

export const db = drizzle(client, { schema })

export type DB = typeof db
