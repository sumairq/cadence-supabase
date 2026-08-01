-- Distinct languages offered across the published directory, for the filter
-- dropdown.
--
-- Exists so the option list is computed in Postgres. The alternative — select
-- every published instructor's `languages` array and dedupe in the app — is the
-- exact "fetch everything and filter in the browser" shape the directory is
-- supposed to avoid, and it would grow with the table.
--
-- Deliberately NOT security definer, unlike the policy helpers. This one runs
-- with the caller's privileges, so the `instructors` policies still apply and
-- the list can only ever describe rows that caller may already see.

CREATE OR REPLACE FUNCTION "public"."directory_languages"()
RETURNS TABLE ("language" text)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT DISTINCT unnest(i.languages) AS language
  FROM public.instructors i
  WHERE i.is_published
  ORDER BY 1;
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION "public"."directory_languages"() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."directory_languages"() TO "authenticated";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."directory_languages"() FROM "anon";
