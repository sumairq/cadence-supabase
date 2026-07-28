import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

config({ path: ".env.local" });

// Empty string is fine for `generate` (schema-only, no DB). `migrate`/`push`
// will fail clearly if DIRECT_URL isn't set.
const directUrl = process.env.DIRECT_URL ?? "";

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  // Migrations run over the DIRECT connection (:5432), never the pooler.
  dbCredentials: { url: directUrl },
  // We only manage our own tables; Supabase owns auth/storage/etc.
  schemaFilter: ["public"],
  verbose: true,
  strict: true,
});
