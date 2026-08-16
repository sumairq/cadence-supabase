"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import {
  AVATARS_BUCKET,
  CREDENTIALS_BUCKET,
  AVATAR_RULES,
  CREDENTIAL_RULES,
  buildObjectPath,
  validateUpload,
  type UploadRules,
} from "@/lib/storage";

/**
 * Instructor dashboard mutations.
 *
 * Every one of these runs on the caller's session, so RLS and the column
 * grants are in force. The auth checks below are for a decent error message —
 * the database refuses regardless. A Server Action is reachable by direct POST,
 * so nothing here may assume the UI was involved.
 */

// Only the type is exported: a "use server" module may export nothing but
// async functions, so the idle value lives in the client component.
export type ActionState = { error: string | null; notice: string | null };

const DASHBOARD_PATH = "/dashboard/instructor";

function fail(error: string): ActionState {
  return { error, notice: null };
}

function ok(notice: string): ActionState {
  return { error: null, notice };
}

function readText(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

/** "English, Spanish , " -> ["English", "Spanish"] */
function readLanguages(formData: FormData): string[] {
  return readText(formData, "languages")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "")
    .slice(0, 12);
}

/**
 * Dollars in the form, cents in the database. Empty means "not set yet", which
 * is legal — instructors_publishable_check only requires a rate at publish
 * time, so a listing can be saved half-finished.
 */
function readRateCents(formData: FormData): number | null | "invalid" {
  const raw = readText(formData, "hourlyRate");
  if (raw === "") return null;
  const dollars = Number(raw);
  if (!Number.isFinite(dollars) || dollars < 0) return "invalid";
  return Math.round(dollars * 100);
}

async function requireUserId(): Promise<
  { id: string } | { error: ActionState }
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: fail("You need to be signed in.") };
  return { id: user.id };
}

/**
 * Creates or updates the caller's own listing.
 *
 * `profile_id` is set from the session, never from the form. Even if it were
 * forged, instructors_insert_own / instructors_update_own compare it to
 * auth.uid(), and `is_published` is absent from the column grants entirely.
 */
export async function saveListingAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const auth = await requireUserId();
  if ("error" in auth) return auth.error;

  const headline = readText(formData, "headline");
  const bio = readText(formData, "bio");
  if (headline === "") return fail("A headline is required.");

  const rateCents = readRateCents(formData);
  if (rateCents === "invalid") {
    return fail("Hourly rate must be a number of dollars, or blank.");
  }

  const categoryId = readText(formData, "categoryId");
  const location = readText(formData, "location");

  const supabase = await createClient();
  const { error } = await supabase.from("instructors").upsert(
    {
      profile_id: auth.id,
      headline,
      bio,
      category_id: categoryId === "" ? null : categoryId,
      hourly_rate_cents: rateCents,
      languages: readLanguages(formData),
      location: location === "" ? null : location,
    },
    { onConflict: "profile_id" },
  );

  if (error) return fail(error.message);

  revalidatePath(DASHBOARD_PATH);
  revalidatePath("/instructors");
  return ok("Listing saved.");
}

/** Shared upload path: validate, store, return the object key. */
async function uploadTo(
  bucket: string,
  rules: UploadRules,
  kind: "avatar" | "credential",
  formData: FormData,
): Promise<{ path: string; userId: string } | { error: ActionState }> {
  const auth = await requireUserId();
  if ("error" in auth) return auth;

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { error: fail("Choose a file first.") };
  }

  // Server-side re-check. The browser ran the same validator for a fast error,
  // but a Server Action is reachable by direct POST, so that result is only a
  // hint. The bucket's own file_size_limit / allowed_mime_types is the last
  // and authoritative gate.
  const validation = validateUpload(file, rules);
  if (!validation.ok) return { error: fail(validation.error) };

  const supabase = await createClient();
  const path = buildObjectPath(auth.id, kind, file.type);

  const { error } = await supabase.storage
    .from(bucket)
    .upload(path, file, { contentType: file.type, upsert: true });

  if (error) return { error: fail(error.message) };
  return { path, userId: auth.id };
}

export async function uploadAvatarAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const result = await uploadTo(AVATARS_BUCKET, AVATAR_RULES, "avatar", formData);
  if ("error" in result) return result.error;

  const supabase = await createClient();
  const { error } = await supabase
    .from("instructors")
    .update({ avatar_url: result.path })
    .eq("profile_id", result.userId);

  if (error) return fail(error.message);

  revalidatePath(DASHBOARD_PATH);
  revalidatePath("/instructors");
  return ok("Avatar updated.");
}

export async function uploadCredentialAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const result = await uploadTo(
    CREDENTIALS_BUCKET,
    CREDENTIAL_RULES,
    "credential",
    formData,
  );
  if ("error" in result) return result.error;

  revalidatePath(DASHBOARD_PATH);
  return ok("Credential uploaded. Only you and admins can open it.");
}

export async function deleteCredentialAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const auth = await requireUserId();
  if ("error" in auth) return auth.error;

  const path = readText(formData, "path");
  if (path === "") return fail("Nothing selected.");

  // The storage policy allows deletes only under the caller's own uid folder,
  // so a forged path outside it removes nothing.
  const supabase = await createClient();
  const { error } = await supabase.storage
    .from(CREDENTIALS_BUCKET)
    .remove([path]);

  if (error) return fail(error.message);

  revalidatePath(DASHBOARD_PATH);
  return ok("Credential removed.");
}

/**
 * Adds an open slot.
 *
 * `status` is never sent: `authenticated` holds no column privilege for it, so
 * it takes its 'open' default. book_slot() remains the only writer.
 */
export async function createSlotAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const auth = await requireUserId();
  if ("error" in auth) return auth.error;

  const startsAtLocal = readText(formData, "startsAt");
  const durationMinutes = Number(readText(formData, "durationMinutes") || "60");

  if (startsAtLocal === "") return fail("Pick a start time.");
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    return fail("Duration must be a positive number of minutes.");
  }

  // The datetime-local input has no timezone; the rest of the app displays UTC,
  // so it is read as UTC to stay consistent.
  const startsAt = new Date(`${startsAtLocal}:00Z`);
  if (Number.isNaN(startsAt.getTime())) return fail("That start time is invalid.");
  if (startsAt.getTime() < Date.now()) {
    return fail("That start time is in the past.");
  }

  const endsAt = new Date(startsAt.getTime() + durationMinutes * 60_000);

  const supabase = await createClient();
  const { data: listing } = await supabase
    .from("instructors")
    .select("id")
    .eq("profile_id", auth.id)
    .maybeSingle();

  if (!listing) return fail("Create your listing before adding slots.");

  const { error } = await supabase.from("availability_slots").insert({
    instructor_id: listing.id,
    starts_at: startsAt.toISOString(),
    ends_at: endsAt.toISOString(),
  });

  if (error) return fail(error.message);

  revalidatePath(DASHBOARD_PATH);
  // The `(app)` route group is load-bearing in this string — see the note in
  // src/app/(app)/instructors/[id]/actions.ts. Omitting it fails silently.
  revalidatePath("/(app)/instructors/[id]", "page");
  return ok("Slot added.");
}

/**
 * Removes an open slot.
 *
 * slots_delete_own_open carries `status = 'open'` in its USING clause, so a
 * booked slot is not even targetable — which is what stops an instructor
 * deleting a session out from under a client, and stops the ON DELETE CASCADE
 * from taking that client's booking row with it. A booked slot here simply
 * affects zero rows, so the outcome is reported rather than assumed.
 */
export async function deleteSlotAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const auth = await requireUserId();
  if ("error" in auth) return auth.error;

  const slotId = readText(formData, "slotId");
  if (slotId === "") return fail("Nothing selected.");

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("availability_slots")
    .delete()
    .eq("id", slotId)
    .select("id");

  if (error) return fail(error.message);
  if ((data ?? []).length === 0) {
    return fail("That slot is booked, so it can't be removed.");
  }

  revalidatePath(DASHBOARD_PATH);
  revalidatePath("/(app)/instructors/[id]", "page");
  return ok("Slot removed.");
}
