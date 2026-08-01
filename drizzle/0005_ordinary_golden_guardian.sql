CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "categories_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "instructors" ALTER COLUMN "headline" SET DEFAULT '';--> statement-breakpoint
ALTER TABLE "instructors" ALTER COLUMN "bio" SET DEFAULT '';--> statement-breakpoint
ALTER TABLE "instructors" ADD COLUMN "category_id" uuid;--> statement-breakpoint
ALTER TABLE "instructors" ADD COLUMN "hourly_rate_cents" integer;--> statement-breakpoint
ALTER TABLE "instructors" ADD COLUMN "languages" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "instructors" ADD COLUMN "location" text;--> statement-breakpoint
ALTER TABLE "instructors" ADD COLUMN "avatar_url" text;--> statement-breakpoint
ALTER TABLE "instructors" ADD COLUMN "is_published" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "instructors" ADD CONSTRAINT "instructors_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instructors" ADD CONSTRAINT "instructors_profile_id_unique" UNIQUE("profile_id");--> statement-breakpoint
ALTER TABLE "instructors" ADD CONSTRAINT "instructors_hourly_rate_check" CHECK ("instructors"."hourly_rate_cents" IS NULL OR "instructors"."hourly_rate_cents" >= 0);--> statement-breakpoint
ALTER TABLE "instructors" ADD CONSTRAINT "instructors_publishable_check" CHECK (NOT "instructors"."is_published" OR ("instructors"."category_id" IS NOT NULL AND "instructors"."hourly_rate_cents" IS NOT NULL));