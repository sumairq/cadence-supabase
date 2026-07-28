import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("Missing DATABASE_URL (Supabase pooled connection)");
}

// Pooled (Supavisor) connection. `prepare: false` is required with pgbouncer
// transaction pooling. This connects as the Postgres role and BYPASSES RLS —
// so it is used only for trusted seed/admin work, never the booking path.
const client = postgres(databaseUrl, { prepare: false });

export const db = drizzle(client, { schema });
