CREATE TYPE "public"."payment_status" AS ENUM('pending', 'paid', 'failed', 'refunded');--> statement-breakpoint
ALTER TYPE "public"."slot_status" ADD VALUE 'held' BEFORE 'booked';--> statement-breakpoint
CREATE TABLE "stripe_events" (
	"stripe_event_id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "bookings" DROP CONSTRAINT "bookings_slot_id_unique";--> statement-breakpoint
ALTER TABLE "instructors" DROP CONSTRAINT "instructors_publishable_check";--> statement-breakpoint
ALTER TABLE "availability_slots" ADD COLUMN "held_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "payment_status" "payment_status" DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "stripe_checkout_session_id" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "stripe_payment_intent_id" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "amount_cents" integer;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "application_fee_cents" integer;--> statement-breakpoint
ALTER TABLE "instructors" ADD COLUMN "stripe_account_id" text;--> statement-breakpoint
ALTER TABLE "instructors" ADD COLUMN "charges_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "instructors" ADD COLUMN "payouts_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "availability_slots_held_until_idx" ON "availability_slots" USING btree ("held_until") WHERE "availability_slots"."held_until" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_slot_id_live_unique" ON "bookings" USING btree ("slot_id") WHERE "bookings"."payment_status" <> 'failed';--> statement-breakpoint
ALTER TABLE "instructors" ADD CONSTRAINT "instructors_stripe_account_id_unique" UNIQUE("stripe_account_id");--> statement-breakpoint
ALTER TABLE "availability_slots" ADD CONSTRAINT "availability_slots_held_until_check" CHECK (("availability_slots"."status"::text = 'held') = ("availability_slots"."held_until" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_amount_check" CHECK (("bookings"."amount_cents" IS NULL OR "bookings"."amount_cents" >= 0)
          AND ("bookings"."application_fee_cents" IS NULL OR "bookings"."application_fee_cents" >= 0)
          AND ("bookings"."application_fee_cents" IS NULL OR "bookings"."amount_cents" IS NULL
               OR "bookings"."application_fee_cents" <= "bookings"."amount_cents"));--> statement-breakpoint
ALTER TABLE "instructors" ADD CONSTRAINT "instructors_publishable_check" CHECK (NOT "instructors"."is_published" OR ("instructors"."category_id" IS NOT NULL AND "instructors"."hourly_rate_cents" IS NOT NULL AND "instructors"."charges_enabled"));