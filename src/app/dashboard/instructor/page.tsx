import Link from "next/link";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { requireViewer } from "@/lib/viewer";
import { formatSlot } from "@/lib/format";
import { formatRate } from "@/lib/directory";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AVATARS_BUCKET,
  CREDENTIALS_BUCKET,
  AVATAR_RULES,
  CREDENTIAL_RULES,
  acceptAttribute,
  createCredentialSignedUrl,
} from "@/lib/storage";
import { ActionForm } from "./action-form";
import {
  saveListingAction,
  uploadAvatarAction,
  uploadCredentialAction,
  deleteCredentialAction,
  createSlotAction,
  deleteSlotAction,
} from "./actions";

export const metadata: Metadata = { title: "Instructor · Cadence" };
export const dynamic = "force-dynamic";

const inputClass =
  "h-9 w-full rounded-md bg-transparent px-3 text-sm ring-1 ring-foreground/15 " +
  "focus:outline-none focus:ring-2 focus:ring-foreground/40";

export default async function InstructorDashboardPage() {
  const viewer = await requireViewer("/dashboard/instructor");
  const supabase = await createClient();

  // instructors_select_own is what returns this; a user with no listing simply
  // gets null and is offered the create form.
  const { data: listing } = await supabase
    .from("instructors")
    .select(
      "id, headline, bio, category_id, hourly_rate_cents, languages, location, avatar_url, is_published",
    )
    .eq("profile_id", viewer.id)
    .maybeSingle();

  const { data: categories } = await supabase
    .from("categories")
    .select("id, name")
    .order("name");

  // Slots and bookings only exist once there is a listing.
  const [slotsResult, bookingsResult, credentialsResult] = await Promise.all([
    listing
      ? supabase
          .from("availability_slots")
          // slots_select_own returns booked ones too, unlike the public
          // slots_select_open — that is the point of the owner policy.
          .select("id, starts_at, ends_at, status")
          .eq("instructor_id", listing.id)
          .order("starts_at")
      : Promise.resolve({ data: [], error: null }),
    listing
      ? supabase
          .from("bookings")
          // bookings_select_instructor (owns_slot) admits these; the client's
          // name resolves through profiles_select_own_bookers.
          .select(
            "id, created_at, profiles(full_name), availability_slots(starts_at, ends_at)",
          )
      : Promise.resolve({ data: [], error: null }),
    // Path-based storage policy: listing our own uid folder is all we may do.
    supabase.storage.from(CREDENTIALS_BUCKET).list(viewer.id),
  ]);

  const slots = slotsResult.data ?? [];
  const bookings = bookingsResult.data ?? [];
  const openSlots = slots.filter((s) => s.status === "open");
  const bookedSlots = slots.filter((s) => s.status === "booked");

  // Private bucket: there is no public URL, so each file gets a short-lived
  // signed one, minted against this session.
  const credentials = await Promise.all(
    (credentialsResult.data ?? [])
      .filter((object) => object.id !== null)
      .map(async (object) => {
        const path = `${viewer.id}/${object.name}`;
        const signed = await createCredentialSignedUrl(supabase, path, 60);
        return {
          name: object.name,
          path,
          url: "url" in signed ? signed.url : null,
        };
      }),
  );

  const avatarPublicUrl = listing?.avatar_url
    ? supabase.storage.from(AVATARS_BUCKET).getPublicUrl(listing.avatar_url).data
        .publicUrl
    : null;

  return (
    <div className="flex flex-col gap-10">
      {/* ---------------------------------------------------------------- */}
      <section aria-labelledby="listing">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
          <h2 id="listing" className="text-lg font-medium">
            {listing ? "Your listing" : "Create your listing"}
          </h2>
          {listing && (
            <span className="text-sm text-muted-foreground">
              {listing.is_published ? (
                <>
                  Published ·{" "}
                  <Link
                    href={`/instructors/${listing.id}`}
                    className="underline underline-offset-4"
                  >
                    View public page
                  </Link>
                </>
              ) : (
                "Unpublished — an admin publishes listings"
              )}
            </span>
          )}
        </div>

        {listing && !listing.is_published && (
          <p className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
            This listing is not in the directory yet. A category and an hourly
            rate are required before it can be published.
          </p>
        )}

        <div className="rounded-lg bg-card p-5 ring-1 ring-foreground/10">
          <ActionForm
            action={saveListingAction}
            submitLabel={listing ? "Save listing" : "Create listing"}
            pendingLabel="Saving…"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2 sm:col-span-2">
                <Label htmlFor="headline">Headline</Label>
                <Input
                  id="headline"
                  name="headline"
                  required
                  maxLength={120}
                  defaultValue={listing?.headline ?? ""}
                  placeholder="Classical guitar and music theory"
                />
              </div>

              <div className="flex flex-col gap-2 sm:col-span-2">
                <Label htmlFor="bio">Bio</Label>
                <textarea
                  id="bio"
                  name="bio"
                  rows={4}
                  maxLength={2000}
                  defaultValue={listing?.bio ?? ""}
                  className="w-full rounded-md bg-transparent p-3 text-sm ring-1 ring-foreground/15 focus:outline-none focus:ring-2 focus:ring-foreground/40"
                  placeholder="What a session with you looks like."
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="categoryId">Category</Label>
                <select
                  id="categoryId"
                  name="categoryId"
                  defaultValue={listing?.category_id ?? ""}
                  className={inputClass}
                >
                  <option value="">Not set</option>
                  {(categories ?? []).map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="hourlyRate">Hourly rate (USD)</Label>
                <Input
                  id="hourlyRate"
                  name="hourlyRate"
                  type="number"
                  min={0}
                  step={5}
                  defaultValue={
                    listing?.hourly_rate_cents === null ||
                    listing?.hourly_rate_cents === undefined
                      ? ""
                      : listing.hourly_rate_cents / 100
                  }
                  placeholder="90"
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="location">Location</Label>
                <Input
                  id="location"
                  name="location"
                  maxLength={80}
                  defaultValue={listing?.location ?? ""}
                  placeholder="Kyoto"
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="languages">Languages</Label>
                <Input
                  id="languages"
                  name="languages"
                  defaultValue={(listing?.languages ?? []).join(", ")}
                  placeholder="English, Japanese"
                />
              </div>
            </div>
          </ActionForm>
        </div>
      </section>

      {/* ---------------------------------------------------------------- */}
      {listing && (
        <>
          <section aria-labelledby="images">
            <h2 id="images" className="mb-4 text-lg font-medium">
              Profile image
            </h2>
            <div className="flex flex-wrap items-start gap-6 rounded-lg bg-card p-5 ring-1 ring-foreground/10">
              {avatarPublicUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={avatarPublicUrl}
                  alt=""
                  className="size-20 rounded-full object-cover ring-1 ring-foreground/10"
                />
              ) : (
                <div className="grid size-20 place-items-center rounded-full bg-foreground/5 text-xs text-muted-foreground">
                  None
                </div>
              )}

              <ActionForm
                action={uploadAvatarAction}
                submitLabel="Upload avatar"
                pendingLabel="Uploading…"
                variant="outline"
                size="sm"
                compact
                className="flex-1"
              >
                <input
                  type="file"
                  name="file"
                  accept={acceptAttribute(AVATAR_RULES)}
                  className="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-md file:border-0 file:bg-foreground/5 file:px-3 file:py-2 file:text-sm"
                />
                <p className="mt-2 text-xs text-muted-foreground">
                  Public. JPEG, PNG, WebP or AVIF, up to{" "}
                  {AVATAR_RULES.maxBytes / (1024 * 1024)} MB.
                </p>
              </ActionForm>
            </div>
          </section>

          {/* -------------------------------------------------------------- */}
          <section aria-labelledby="credentials">
            <h2 id="credentials" className="mb-1 text-lg font-medium">
              Credentials
            </h2>
            <p className="mb-4 text-sm text-muted-foreground">
              Private. Stored in a non-public bucket and opened through
              short-lived signed links — only you and admins can read them.
            </p>

            <div className="flex flex-col gap-4 rounded-lg bg-card p-5 ring-1 ring-foreground/10">
              {credentials.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No documents uploaded.
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {credentials.map((credential) => (
                    <li
                      key={credential.path}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-foreground/5 px-3 py-2"
                    >
                      <span className="font-mono text-sm">
                        {credential.name}
                      </span>
                      <span className="flex items-center gap-4">
                        {credential.url ? (
                          <a
                            href={credential.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-sm underline underline-offset-4"
                          >
                            Open (60s link)
                          </a>
                        ) : (
                          <span className="text-sm text-muted-foreground">
                            Unavailable
                          </span>
                        )}
                        <ActionForm
                          action={deleteCredentialAction}
                          submitLabel="Remove"
                          pendingLabel="Removing…"
                          variant="outline"
                          size="sm"
                          compact
                          hidden={{ path: credential.path }}
                        />
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              <ActionForm
                action={uploadCredentialAction}
                submitLabel="Upload credential"
                pendingLabel="Uploading…"
                variant="outline"
                size="sm"
                compact
              >
                <input
                  type="file"
                  name="file"
                  accept={acceptAttribute(CREDENTIAL_RULES)}
                  className="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-md file:border-0 file:bg-foreground/5 file:px-3 file:py-2 file:text-sm"
                />
                <p className="mt-2 text-xs text-muted-foreground">
                  PDF or image, up to {CREDENTIAL_RULES.maxBytes / (1024 * 1024)}{" "}
                  MB.
                </p>
              </ActionForm>
            </div>
          </section>

          {/* -------------------------------------------------------------- */}
          <section aria-labelledby="slots">
            <h2 id="slots" className="mb-4 text-lg font-medium">
              Availability
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                {openSlots.length} open · {bookedSlots.length} booked
              </span>
            </h2>

            <div className="mb-4 rounded-lg bg-card p-5 ring-1 ring-foreground/10">
              <ActionForm
                action={createSlotAction}
                submitLabel="Add slot"
                pendingLabel="Adding…"
                size="sm"
                compact
              >
                <div className="flex flex-wrap items-end gap-4">
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="startsAt">Starts (UTC)</Label>
                    <Input
                      id="startsAt"
                      name="startsAt"
                      type="datetime-local"
                      required
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="durationMinutes">Minutes</Label>
                    <Input
                      id="durationMinutes"
                      name="durationMinutes"
                      type="number"
                      min={15}
                      step={15}
                      defaultValue={60}
                      className="w-28"
                    />
                  </div>
                </div>
              </ActionForm>
            </div>

            {slots.length === 0 ? (
              <p className="rounded-lg border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">
                No slots yet.
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {slots.map((slot) => (
                  <li
                    key={slot.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-card px-4 py-3 ring-1 ring-foreground/10"
                  >
                    <span className="text-sm">
                      {formatSlot(slot.starts_at, slot.ends_at)}
                    </span>
                    <span className="flex items-center gap-4">
                      <span
                        className={
                          slot.status === "booked"
                            ? "rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-700 dark:text-emerald-400"
                            : "rounded-full bg-foreground/5 px-2 py-0.5 text-xs text-muted-foreground"
                        }
                      >
                        {slot.status}
                      </span>
                      {slot.status === "open" ? (
                        <ActionForm
                          action={deleteSlotAction}
                          submitLabel="Remove"
                          pendingLabel="Removing…"
                          variant="outline"
                          size="sm"
                          compact
                          hidden={{ slotId: slot.id }}
                        />
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          Booked slots can&apos;t be removed
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* -------------------------------------------------------------- */}
          <section aria-labelledby="received">
            <h2 id="received" className="mb-4 text-lg font-medium">
              Bookings received
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                {bookings.length}
              </span>
            </h2>

            {bookings.length === 0 ? (
              <p className="rounded-lg border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">
                Nobody has booked you yet.
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {bookings.map((booking) => (
                  <li
                    key={booking.id}
                    className="flex flex-wrap items-baseline justify-between gap-3 rounded-lg bg-card px-4 py-3 ring-1 ring-foreground/10"
                  >
                    <span className="font-medium">
                      {booking.profiles?.full_name ?? "Client"}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {booking.availability_slots
                        ? formatSlot(
                            booking.availability_slots.starts_at,
                            booking.availability_slots.ends_at,
                          )
                        : "—"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <p className="text-xs text-muted-foreground">
            Rate shown publicly: {formatRate(listing.hourly_rate_cents)}
          </p>
        </>
      )}
    </div>
  );
}
