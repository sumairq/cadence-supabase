-- Move the directory's trigram index onto the generated search_text column.
--
-- Migration 0006 indexed the expression (headline || ' ' || bio). That index is
-- only usable by a query written with the identical expression — and PostgREST
-- cannot write one, because its filter syntax addresses columns, not
-- expressions. So the index was unreachable from the only client that needs it.
--
-- Migration 0009 materialised the same concatenation as a generated column.
-- Indexing that column instead makes `search_text=ilike.*term*` — which
-- PostgREST CAN express — index-backed.
--
-- Still partial on is_published: the directory never reads an unpublished row.

DROP INDEX IF EXISTS "public"."instructors_search_trgm_idx";
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "instructors_search_text_trgm_idx"
  ON "public"."instructors"
  USING gin ("search_text" "extensions"."gin_trgm_ops")
  WHERE "is_published";
--> statement-breakpoint

-- search_text is GENERATED ALWAYS, so Postgres refuses any write to it
-- regardless of privileges. No column grant is needed or possible.
GRANT SELECT ON "public"."instructors" TO "authenticated";
