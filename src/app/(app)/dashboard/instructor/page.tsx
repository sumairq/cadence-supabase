import Link from "next/link";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { requireViewer } from "@/lib/viewer";
import { formatSlot } from "@/lib/format";
import { formatRate } from "@/lib/directory";
import { formatMoney, netToInstructorCents, PAYMENT_LABELS } from "@/lib/money";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/app/empty-state";
import { Label } from "@/components/ui/label";
import {
  AVATARS_BUCKET,
  CREDENTIALS_BUCKET,
  AVATAR_RULES,
  CREDENTIAL_RULES,
  acceptAttribute,
  createCredentialSignedUrl,
} from "@/lib/storage";
import { stripeConfigured, PLATFORM_FEE_BPS } from "@/lib/stripe/server";
import { fetchAccountStatus } from "@/lib/stripe/connect";
import { ActionForm } from "./action-form";
import {
  saveListingAction,
  uploadAvatarAction,
  uploadCredentialAction,
  deleteCredentialAction,
  createSlotAction,
  deleteSlotAction,
} from "./actions";
import {
  startConnectOnboardingAction,
  refreshConnectOnboardingAction,
} from "./connect-actions";

// "Teaching", matching the header link and the tab strip.
export const metadata: Metadata = {
  title: "Teaching · Cadence",
  robots: { index: false, follow: true },
};
export const dynamic = "force-dynamic";

// Matches the shadcn Input's metrics so a select sits level with the fields
// beside it. Same string as the directory filter bar uses.
const inputClass =
  "h-9 w-full rounded-a border border-a-rule-strong bg-a-surface px-2.5 text-a-ui text-a-ink " +
  "focus:outline-2 focus:outline-offset-2 focus:outline-a-focus";

export default async function InstructorDashboardPage() {
  const viewer = await requireViewer("/dashboard/instructor");
  const supabase = await createClient();

  // instructors_select_own is what returns this; a user with no listing simply
  // gets null and is offered the create form.
  // Single string literal: postgrest-js parses this at the type level, and
  // concatenation widens it to `string`, degrading every field to an error type.
  const { data: listing } = await supabase
    .from("instructors")
    .select(
      "id, headline, bio, category_id, hourly_rate_cents, languages, location, avatar_url, is_published, stripe_account_id, charges_enabled, payouts_enabled",
    )
    .eq("profile_id", viewer.id)
    .maybeSingle();

  // What Stripe currently believes, for the case where onboarding just
  // finished and the account.updated webhook has not landed yet. Read-only:
  // the database columns above are the ones that gate publishing, and only the
  // verified webhook writes them.
  const liveStatus =
    listing?.stripe_account_id && stripeConfigured()
      ? await fetchAccountStatus(listing.stripe_account_id)
      : null;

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
          // Single string literal — postgrest-js parses this at the type level.
          .select(
            "id, created_at, payment_status, amount_cents, application_fee_cents, profiles(full_name), availability_slots(starts_at, ends_at)",
          )
      : Promise.resolve({ data: [], error: null }),
    // Path-based storage policy: listing our own uid folder is all we may do.
    supabase.storage.from(CREDENTIALS_BUCKET).list(viewer.id),
  ]);

  const slots = slotsResult.data ?? [];
  const bookings = bookingsResult.data ?? [];

  // Summed over rows already fetched for the list below, so this costs no
  // extra query and no extra rows on the wire. Only settled money counts:
  // 'pending' is a hold that may never pay, and 'refunded' has gone back.
  const paidBookings = bookings.filter((b) => b.payment_status === "paid");
  const grossCents = paidBookings.reduce((sum, b) => sum + (b.amount_cents ?? 0), 0);
  const feesCents = paidBookings.reduce(
    (sum, b) => sum + (b.application_fee_cents ?? 0),
    0,
  );
  const netCents = grossCents - feesCents;
  const awaitingCount = bookings.filter((b) => b.payment_status === "pending").length;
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
          <h2 id="listing" className="font-display text-a-title font-semibold text-a-ink">
            {listing ? "Your listing" : "Create your listing"}
          </h2>
          {listing && (
            <span className="text-a-ui text-a-ink-muted">
              {listing.is_published ? (
                <>
                  Published ·{" "}
                  <Link
                    href={`/instructors/${listing.id}`}
                    className="rounded-a underline underline-offset-4 transition-colors hover:text-a-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-focus"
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
          <p className="mb-4 rounded-a border border-a-honey/50 bg-a-honey/10 px-3 py-2 text-a-ui text-a-ink">
            This listing is not in the directory yet. A category, an hourly rate
            and a Stripe account that can accept charges are all required before
            it can be published.
          </p>
        )}

        <div className="rounded-a border border-a-rule bg-a-surface p-5">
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
                  className="w-full rounded-a border border-a-rule-strong bg-a-surface p-3 text-a-ui text-a-ink focus:outline-2 focus:outline-offset-2 focus:outline-a-focus"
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
          <section aria-labelledby="payouts">
            <h2 id="payouts" className="mb-1 font-display text-a-title font-semibold text-a-ink">
              Payouts
            </h2>
            <p className="mb-4 text-a-ui text-a-ink-muted">
              Clients pay Cadence at checkout; Stripe moves your share to your
              own account automatically. Cadence keeps{" "}
              {PLATFORM_FEE_BPS / 100}% per session.
            </p>

            <div className="flex flex-col gap-4 rounded-a border border-a-rule bg-a-surface p-5">
              <dl className="grid gap-x-8 gap-y-2 text-a-ui sm:grid-cols-[max-content_1fr]">
                <dt className="text-a-ink-muted">Stripe account</dt>
                <dd>
                  {listing.stripe_account_id ? (
                    <code className="font-mono text-a-caption text-a-ink">
                      {listing.stripe_account_id}
                    </code>
                  ) : (
                    "Not connected"
                  )}
                </dd>

                <dt className="text-a-ink-muted">Can accept charges</dt>
                <dd>
                  <StatusPill on={listing.charges_enabled} />
                </dd>

                <dt className="text-a-ink-muted">Payouts enabled</dt>
                <dd>
                  <StatusPill on={listing.payouts_enabled} />
                </dd>
              </dl>

              <dl className="grid gap-x-8 gap-y-2 border-t border-a-rule pt-4 text-a-ui sm:grid-cols-[max-content_1fr]">
                <dt className="text-a-ink-muted">Gross (paid sessions)</dt>
                <dd className="tnum text-a-ink">{formatMoney(grossCents)}</dd>
                <dt className="text-a-ink-muted">
                  Cadence fee ({PLATFORM_FEE_BPS / 100}%)
                </dt>
                <dd className="tnum text-a-ink-muted">−{formatMoney(feesCents)}</dd>
                <dt className="font-medium text-a-ink">Your earnings</dt>
                <dd className="tnum font-semibold text-a-ink">{formatMoney(netCents)}</dd>
              </dl>

              <p className="text-a-caption text-a-ink-faint">
                <span className="tnum">{paidBookings.length}</span> paid session
                {paidBookings.length === 1 ? "" : "s"}
                {awaitingCount > 0 && `, ${awaitingCount} awaiting payment`}.
                Stripe pays this out to your account on its own schedule —
                Cadence never holds your money.
              </p>

              {/* Stripe's live view, shown only when it disagrees with ours —
                  which means an account.updated webhook is still in flight. */}
              {liveStatus &&
                (liveStatus.chargesEnabled !== listing.charges_enabled ||
                  liveStatus.payoutsEnabled !== listing.payouts_enabled) && (
                  <p className="rounded-a border border-a-rule-strong bg-a-muted px-3 py-2 text-a-ui text-a-ink-muted">
                    Stripe reports charges{" "}
                    {liveStatus.chargesEnabled ? "enabled" : "disabled"} and
                    payouts{" "}
                    {liveStatus.payoutsEnabled ? "enabled" : "disabled"}. Your
                    listing updates when Stripe confirms it by webhook — only a
                    signed webhook may change the values above.
                  </p>
                )}

              {liveStatus && liveStatus.currentlyDue.length > 0 && (
                <p className="rounded-a border border-a-honey/50 bg-a-honey/10 px-3 py-2 text-a-ui text-a-ink">
                  Stripe still needs: {liveStatus.currentlyDue.join(", ")}.
                </p>
              )}

              {!stripeConfigured() && (
                <p className="rounded-a border border-destructive/40 bg-destructive/10 px-3 py-2 text-a-ui text-destructive">
                  Stripe is not configured on this deployment. Set
                  STRIPE_SECRET_KEY to enable onboarding.
                </p>
              )}

              <div>
                {listing.stripe_account_id ? (
                  <ActionForm
                    action={refreshConnectOnboardingAction}
                    submitLabel={
                      listing.charges_enabled
                        ? "Manage Stripe details"
                        : "Finish Stripe setup"
                    }
                    pendingLabel="Opening Stripe…"
                    variant={listing.charges_enabled ? "outline" : "default"}
                    size="sm"
                    compact
                  />
                ) : (
                  <ActionForm
                    action={startConnectOnboardingAction}
                    submitLabel="Set up payouts with Stripe"
                    pendingLabel="Contacting Stripe…"
                    size="sm"
                    compact
                  />
                )}
              </div>
            </div>
          </section>

          <section aria-labelledby="images">
            <h2 id="images" className="mb-4 font-display text-a-title font-semibold text-a-ink">
              Profile image
            </h2>
            <div className="flex flex-wrap items-start gap-6 rounded-a border border-a-rule bg-a-surface p-5">
              {avatarPublicUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={avatarPublicUrl}
                  alt=""
                  className="size-20 rounded-full object-cover ring-1 ring-a-rule"
                />
              ) : (
                <div className="grid size-20 place-items-center rounded-full bg-a-muted text-a-caption text-a-ink-faint">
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
                  className="block w-full text-a-ui text-a-ink-muted file:mr-3 file:rounded-a file:border-0 file:bg-a-muted file:px-3 file:py-2 file:text-a-ui file:text-a-ink"
                />
                <p className="mt-2 text-a-caption text-a-ink-faint">
                  Public. JPEG, PNG, WebP or AVIF, up to{" "}
                  {AVATAR_RULES.maxBytes / (1024 * 1024)} MB.
                </p>
              </ActionForm>
            </div>
          </section>

          {/* -------------------------------------------------------------- */}
          <section aria-labelledby="credentials">
            <h2 id="credentials" className="mb-1 font-display text-a-title font-semibold text-a-ink">
              Credentials
            </h2>
            <p className="mb-4 text-a-ui text-a-ink-muted">
              Private. Stored in a non-public bucket and opened through
              short-lived signed links — only you and admins can read them.
            </p>

            <div className="flex flex-col gap-4 rounded-a border border-a-rule bg-a-surface p-5">
              {credentials.length === 0 ? (
                <p className="text-a-ui text-a-ink-faint">
                  No documents uploaded.
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {credentials.map((credential) => (
                    <li
                      key={credential.path}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-a bg-a-muted px-3 py-2"
                    >
                      <span className="font-mono text-a-ui text-a-ink">
                        {credential.name}
                      </span>
                      <span className="flex items-center gap-4">
                        {credential.url ? (
                          <a
                            href={credential.url}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded-a text-a-ui text-a-ink underline underline-offset-4 transition-colors hover:text-a-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a-focus"
                          >
                            Open (60s link)
                          </a>
                        ) : (
                          <span className="text-a-ui text-a-ink-faint">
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
                  className="block w-full text-a-ui text-a-ink-muted file:mr-3 file:rounded-a file:border-0 file:bg-a-muted file:px-3 file:py-2 file:text-a-ui file:text-a-ink"
                />
                <p className="mt-2 text-a-caption text-a-ink-faint">
                  PDF or image, up to {CREDENTIAL_RULES.maxBytes / (1024 * 1024)}{" "}
                  MB.
                </p>
              </ActionForm>
            </div>
          </section>

          {/* -------------------------------------------------------------- */}
          <section aria-labelledby="slots">
            <h2 id="slots" className="mb-4 font-display text-a-title font-semibold text-a-ink">
              Availability
              <span className="ml-2 text-a-ui font-normal text-a-ink-faint">
                <span className="tnum">{openSlots.length}</span> open ·{" "}
                <span className="tnum">{bookedSlots.length}</span> booked
              </span>
            </h2>

            <div className="mb-4 rounded-a border border-a-rule bg-a-surface p-5">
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
              <EmptyState
                title="No availability yet"
                body="Add an hour above and it appears on your public page straight away, ready to be booked."
                action={
                  <Button
                    variant="outline"
                    render={<Link href={`/instructors/${listing.id}`} />}
                  >
                    View public page
                  </Button>
                }
              />
            ) : (
              <ul className="flex flex-col gap-2">
                {slots.map((slot) => (
                  <li
                    key={slot.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-a border border-a-rule bg-a-surface px-4 py-3"
                  >
                    <span className="tnum text-a-ui text-a-ink">
                      {formatSlot(slot.starts_at, slot.ends_at)}
                    </span>
                    <span className="flex items-center gap-4">
                      <Badge tone={slot.status === "booked" ? "pine" : "neutral"}>
                        {slot.status}
                      </Badge>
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
                        <span className="text-a-caption text-a-ink-faint">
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
            <h2 id="received" className="mb-4 font-display text-a-title font-semibold text-a-ink">
              Bookings received
              <span className="tnum ml-2 text-a-ui font-normal text-a-ink-faint">
                {bookings.length}
              </span>
            </h2>

            {bookings.length === 0 ? (
              <EmptyState
                title="No bookings yet"
                body="Bookings arrive here as soon as someone pays. Open availability is what makes that possible."
                action={
                  <Button variant="outline" render={<Link href="#slots" />}>
                    Add availability
                  </Button>
                }
              />
            ) : (
              <ul className="flex flex-col gap-2">
                {bookings.map((booking) => (
                  <li
                    key={booking.id}
                    className="flex flex-wrap items-baseline justify-between gap-3 rounded-a border border-a-rule bg-a-surface px-4 py-3"
                  >
                    <span className="text-a-lead font-medium text-a-ink">
                      {booking.profiles?.full_name ?? "Client"}
                    </span>
                    <span className="flex flex-wrap items-baseline gap-3 text-a-ui text-a-ink-muted">
                      <span>
                        {booking.availability_slots
                          ? formatSlot(
                              booking.availability_slots.starts_at,
                              booking.availability_slots.ends_at,
                            )
                          : "—"}
                      </span>
                      <Badge
                        tone={
                          booking.payment_status === "paid"
                            ? "pine"
                            : booking.payment_status === "pending"
                              ? "honey"
                              : booking.payment_status === "refunded"
                                ? "neutral"
                                : "spent"
                        }
                      >
                        {PAYMENT_LABELS[booking.payment_status]}
                      </Badge>
                      {booking.payment_status === "paid" && (
                        <span className="tnum font-medium text-a-ink">
                          {formatMoney(
                            netToInstructorCents(
                              booking.amount_cents,
                              booking.application_fee_cents,
                            ),
                          )}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <p className="text-a-caption text-a-ink-faint">
            Rate shown publicly:{" "}
            <span className="tnum">{formatRate(listing.hourly_rate_cents)}</span>
          </p>
        </>
      )}
    </div>
  );
}

/** A Stripe capability, on or off. Pine is the palette's "settled". */
function StatusPill({ on }: { on: boolean }) {
  return <Badge tone={on ? "pine" : "spent"}>{on ? "Yes" : "No"}</Badge>;
}
