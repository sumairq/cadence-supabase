/**
 * Phase 1, Checkpoint 5 — prove RLS alone blocks cross-role reads, with the
 * proxy bypassed.
 *
 * Run: pnpm verify:dashboards
 *
 * "Bypassed" is literal here: nothing in this file touches the Next.js server.
 * Every request goes straight to the Supabase Data API with a real user JWT,
 * which is exactly what an attacker would do — the proxy only ever sees traffic
 * that chooses to go through it. If the dashboards were protected by redirects,
 * every assertion below would fail.
 *
 * Roles exercised: a plain client, an instructor, a second instructor, an admin.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { and, eq } from "drizzle-orm";
import { db } from "../src/db";
import { profiles, instructors, availabilitySlots, bookings } from "../src/db/schema";
import type { Database } from "../src/lib/supabase/database.types";
import { CREDENTIALS_BUCKET } from "../src/lib/storage";
import { makeChargeable, type RestoreConnect } from "./support/connect-fixture";

/** Set during setup; always unwound, including on failure. */
let restoreConnect: RestoreConnect | null = null;

type Client = SupabaseClient<Database>;

let failures = 0;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function check(label: string, passed: boolean, detail: string): void {
  if (!passed) failures += 1;
  console.log(`  ${passed ? "PASS" : "FAIL"}  ${label}`);
  console.log(`        ${detail}`);
}

function step(title: string): void {
  console.log(`\n${title}`);
}

// No secret-key client here on purpose: `service_role` holds no grants on
// these tables (see the ground-truth comment below), so it could not read them
// even if we made one. Drizzle is the privileged reader.
const SUPABASE_URL = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
const PUBLISHABLE_KEY = requireEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
const PASSWORD = "cadence-demo-1234";

async function signIn(email: string): Promise<Client> {
  const client = createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error } = await client.auth.signInWithPassword({
    email,
    password: PASSWORD,
  });
  if (error) throw new Error(`${email}: ${error.message}`);
  return client;
}

async function main(): Promise<void> {
  console.log("=".repeat(68));
  console.log("PHASE 1 CP5 — RLS blocks cross-role reads with the proxy bypassed");
  console.log("=".repeat(68));

  const [client, instructorA, instructorB, adminUser] = await Promise.all([
    signIn("client@cadence.dev"),
    signIn("instructor@cadence.dev"),
    signIn("tomas@cadence.dev"),
    signIn("admin@cadence.dev"),
  ]);

  const idOf = async (c: Client): Promise<string> => {
    const {
      data: { user },
    } = await c.auth.getUser();
    if (!user) throw new Error("no session");
    return user.id;
  };
  const [clientId, instructorAId] = await Promise.all([
    idOf(client),
    idOf(instructorA),
  ]);

  // Ground truth comes from Drizzle — the pooled connection as the table
  // owner, which bypasses RLS.
  //
  // Not from the secret key: `service_role` holds NO grants on these tables.
  // Supabase's default privileges never applied because the tables were created
  // by our own migrations, and migration 0001 granted only to `authenticated`.
  // The secret key therefore gets "permission denied" through the Data API,
  // which is a good posture worth keeping — but it means it is useless here.
  const [allProfileRows, allListingRows, allBookingRows] = await Promise.all([
    db.select().from(profiles),
    db.select().from(instructors),
    db.select().from(bookings),
  ]);
  const totalProfiles = allProfileRows.length;
  const totalListings = allListingRows.length;
  const totalBookings = allBookingRows.length;

  console.log(
    `\n  ground truth: ${totalProfiles} profiles, ${totalListings} listings, ${totalBookings} bookings`,
  );

  // -----------------------------------------------------------------------
  step("[1] Client dashboard — a client sees only their own bookings");
  // -----------------------------------------------------------------------
  // Give this client a booking of their own first. Without one, "sees zero
  // bookings" would pass for the wrong reason — the point is that they see
  // THEIRS and not the other client's, not merely that they see nothing.
  const [{ id: myListingId } = { id: null as string | null }] = await db
    .select({ id: instructors.id })
    .from(instructors)
    .where(eq(instructors.profileId, instructorAId));

  // Phase 2: a slot cannot be held unless its instructor is published and
  // charges_enabled. Stand that up for the duration of the run and put it back
  // afterwards — this database is shared with production.
  if (myListingId) {
    restoreConnect = await makeChargeable(myListingId);
  }

  const alreadyMine = allBookingRows.some((b) => b.clientId === clientId);
  if (!alreadyMine && myListingId) {
    const [free] = await db
      .select()
      .from(availabilitySlots)
      .where(
        and(
          eq(availabilitySlots.instructorId, myListingId),
          eq(availabilitySlots.status, "open"),
        ),
      )
      .limit(1);
    if (free) {
      const { data: outcome } = await client.rpc("book_slot", {
        p_slot_id: free.id,
      });
      check(
        "the client can hold an open slot (book_slot -> 'ok')",
        outcome?.status === "ok",
        `book_slot -> ${JSON.stringify(outcome)}`,
      );
    }
  }

  const bookingsNow = await db.select().from(bookings);
  const othersBookings = bookingsNow.filter((b) => b.clientId !== clientId);

  const { data: clientBookings } = await client
    .from("bookings")
    .select("id, client_id");
  const visibleBookingIds = new Set((clientBookings ?? []).map((b) => b.id));
  const foreign = (clientBookings ?? []).filter((b) => b.client_id !== clientId);

  check(
    "the client sees their OWN booking",
    (clientBookings ?? []).length >= 1,
    `read ${clientBookings?.length ?? 0} booking(s) of ${bookingsNow.length} in the database`,
  );
  check(
    "every booking the client can read belongs to them",
    foreign.length === 0,
    `${foreign.length} foreign row(s) visible`,
  );
  check(
    "another client's booking is invisible to them",
    othersBookings.length > 0 &&
      othersBookings.every((b) => !visibleBookingIds.has(b.id)),
    othersBookings.length === 0
      ? "no other client's booking exists to test against — run pnpm verify:race first"
      : `${othersBookings.length} other-client booking(s) exist, ${othersBookings.filter((b) => visibleBookingIds.has(b.id)).length} leaked`,
  );

  // -----------------------------------------------------------------------
  step("[2] Admin dashboard queries, run by a NON-admin");
  // -----------------------------------------------------------------------
  // These are verbatim the queries src/app/dashboard/admin/page.tsx issues.
  const { data: visibleProfiles } = await client
    .from("profiles")
    .select("id, full_name, role");
  const visibleIds = new Set((visibleProfiles ?? []).map((p) => p.id));

  // A client does NOT see "only themselves": profiles_select_published_
  // instructor deliberately exposes the name behind every published listing,
  // which is what lets the directory show "Dr. Maya Chen" instead of
  // "Instructor". The real question is whether anything BEYOND that leaks.
  // Re-read rather than reusing the startup snapshot: the Connect fixture
  // publishes a listing after that snapshot is taken, and profiles_select_
  // published_instructor deliberately exposes the name behind a published
  // listing. Asserting against stale ground truth would fail on correct
  // behaviour.
  const publishedNow = new Set(
    (await db.select().from(instructors))
      .filter((l) => l.isPublished)
      .map((l) => l.profileId),
  );
  const allowed = new Set([clientId, ...publishedNow]);
  const leaked = [...visibleIds].filter((id) => !allowed.has(id));
  check(
    "a client sees only themselves plus published instructors — nothing else",
    leaked.length === 0,
    `visible ${visibleIds.size} of ${totalProfiles}; ${leaked.length} beyond self + published`,
  );

  // Name the specific rows that must stay hidden, so this keeps its teeth even
  // if the seed changes shape.
  const adminProfile = allProfileRows.find((p) => p.role === "admin");
  // Read fresh, and skip the listing the Connect fixture published for this
  // run: the startup snapshot predates that change, and asserting against it
  // would fail on correct behaviour.
  const draftListing = (await db.select().from(instructors)).find(
    (l) => !l.isPublished && l.id !== myListingId,
  );
  const otherClient = allProfileRows.find(
    (p) => p.role === "client" && p.id !== clientId,
  );

  check(
    "the admin's profile is not visible to a client",
    adminProfile !== undefined && !visibleIds.has(adminProfile.id),
    adminProfile
      ? `admin ${adminProfile.fullName} visible=${visibleIds.has(adminProfile.id)}`
      : "no admin in the database — run pnpm db:seed",
  );
  check(
    "an UNPUBLISHED instructor's profile is not visible to a client",
    draftListing !== undefined && !visibleIds.has(draftListing.profileId),
    draftListing
      ? `draft owner visible=${visibleIds.has(draftListing.profileId)}`
      : "no unpublished listing — run pnpm db:seed",
  );
  check(
    "another client's profile is not visible",
    otherClient !== undefined && !visibleIds.has(otherClient.id),
    otherClient
      ? `other client visible=${visibleIds.has(otherClient.id)}`
      : "no second client account found",
  );

  const { data: allBookingsAsClient } = await client
    .from("bookings")
    .select("id, client_id, availability_slots(starts_at)");
  check(
    "a client running the admin bookings query sees only their own",
    (allBookingsAsClient ?? []).every((b) => b.client_id === clientId),
    `returned ${allBookingsAsClient?.length ?? 0} of ${totalBookings}`,
  );

  const { data: draftsAsClient } = await client
    .from("instructors")
    .select("id, is_published")
    .eq("is_published", false);
  check(
    "a client cannot see unpublished listings",
    (draftsAsClient ?? []).length === 0,
    `returned ${draftsAsClient?.length ?? 0} draft(s)`,
  );

  const { data: isAdminForClient } = await client.rpc("is_admin");
  check(
    "is_admin() is false for a client",
    isAdminForClient === false,
    `is_admin() -> ${String(isAdminForClient)}`,
  );

  // -----------------------------------------------------------------------
  step("[3] Admin mutations, attempted by a NON-admin");
  // -----------------------------------------------------------------------
  // Fresh again, for the same reason — and it must genuinely be a draft at the
  // moment of the attempt, or "still unpublished afterwards" proves nothing.
  const draftId =
    (await db.select().from(instructors)).find(
      (l) => !l.isPublished && l.id !== myListingId,
    ) ?? null;

  if (draftId) {
    const { data: publishAsClient } = await client.rpc(
      "set_instructor_published",
      { p_instructor_id: draftId.id, p_published: true },
    );
    check(
      "a client calling set_instructor_published is refused in SQL",
      publishAsClient === "forbidden",
      `RPC returned '${String(publishAsClient)}'`,
    );

    const [stillDraft] = await db
      .select()
      .from(instructors)
      .where(eq(instructors.id, draftId.id));
    check(
      "the listing really is still unpublished afterwards",
      stillDraft?.isPublished === false,
      `is_published=${String(stillDraft?.isPublished)}`,
    );
  }

  const { error: directPublish } = await client
    .from("instructors")
    // @ts-expect-error is_published is deliberately absent from the Update type,
    // mirroring the column grant. Forcing it proves the DB refuses too.
    .update({ is_published: true })
    .eq("is_published", false);
  check(
    "a direct UPDATE of is_published is refused by the column grant",
    directPublish !== null,
    directPublish?.message ?? "UPDATE SUCCEEDED — column grant not enforced",
  );

  // -----------------------------------------------------------------------
  step("[4] Instructor dashboard — scoped to one instructor's own data");
  // -----------------------------------------------------------------------
  const { data: bookingsForA } = await instructorA
    .from("bookings")
    .select("id, availability_slots!inner(instructor_id)");
  const { data: myListing } = await instructorA
    .from("instructors")
    .select("id")
    .eq("profile_id", instructorAId)
    .maybeSingle();

  const strayBookings = (bookingsForA ?? []).filter(
    (b) => b.availability_slots.instructor_id !== myListing?.id,
  );
  check(
    "an instructor sees only bookings against their own slots",
    strayBookings.length === 0,
    `read ${bookingsForA?.length ?? 0} booking(s), ${strayBookings.length} against other listings`,
  );

  const { data: slotsForA } = await instructorA
    .from("availability_slots")
    .select("id, instructor_id, status")
    .eq("status", "booked");
  const strayBooked = (slotsForA ?? []).filter(
    (s) => s.instructor_id !== myListing?.id,
  );
  check(
    "an instructor sees booked slots only on their own listing",
    strayBooked.length === 0,
    `${slotsForA?.length ?? 0} booked slot(s) visible, ${strayBooked.length} foreign`,
  );

  // -----------------------------------------------------------------------
  step("[5] Instructor vs instructor");
  // -----------------------------------------------------------------------
  if (myListing) {
    const { data: editOther } = await instructorB
      .from("instructors")
      .update({ headline: "hijacked by another instructor" })
      .eq("id", myListing.id)
      .select("id");
    check(
      "instructor B cannot edit instructor A's listing",
      (editOther ?? []).length === 0,
      `affected ${(editOther ?? []).length} row(s)`,
    );

    const [slotsOfA] = await db
      .select()
      .from(availabilitySlots)
      .where(
        and(
          eq(availabilitySlots.instructorId, myListing.id),
          eq(availabilitySlots.status, "open"),
        ),
      )
      .limit(1);

    if (slotsOfA) {
      const { data: deleted } = await instructorB
        .from("availability_slots")
        .delete()
        .eq("id", slotsOfA.id)
        .select("id");
      check(
        "instructor B cannot delete instructor A's open slot",
        (deleted ?? []).length === 0,
        `deleted ${(deleted ?? []).length} row(s)`,
      );
    }

    const { error: forgedSlot } = await instructorB
      .from("availability_slots")
      .insert({
        instructor_id: myListing.id,
        starts_at: new Date(Date.now() + 86_400_000).toISOString(),
        ends_at: new Date(Date.now() + 90_000_000).toISOString(),
      });
    check(
      "instructor B cannot add a slot to instructor A's listing",
      forgedSlot !== null,
      forgedSlot?.message ?? "INSERT SUCCEEDED — ownership not enforced",
    );
  }

  // -----------------------------------------------------------------------
  step("[6] A held/booked slot is immutable to its own instructor");
  // -----------------------------------------------------------------------
  // Book one of instructor A's own slots, as the client, so the owner-side
  // checks below always have a target. book_slot() is the only path that can
  // set status to 'booked' — the same function Phase 0 relies on.
  let bookedSlotId: string | null = null;
  if (myListing) {
    const [existing] = await db
      .select()
      .from(availabilitySlots)
      .where(
        and(
          eq(availabilitySlots.instructorId, myListing.id),
          eq(availabilitySlots.status, "booked"),
        ),
      )
      .limit(1);

    if (existing) {
      bookedSlotId = existing.id;
    } else {
      const [target] = await db
        .select()
        .from(availabilitySlots)
        .where(
          and(
            eq(availabilitySlots.instructorId, myListing.id),
            eq(availabilitySlots.status, "open"),
          ),
        )
        .limit(1);

      if (target) {
        const { data: outcome } = await client.rpc("book_slot", {
          p_slot_id: target.id,
        });
        check(
          "the client can hold an open slot (book_slot returns 'ok')",
          outcome?.status === "ok",
          `book_slot -> ${JSON.stringify(outcome)}`,
        );
        if (outcome?.status === "ok") bookedSlotId = target.id;
      }
    }
  }

  if (bookedSlotId) {
    const { data: deletedBooked } = await instructorA
      .from("availability_slots")
      .delete()
      .eq("id", bookedSlotId)
      .select("id");
    check(
      "the OWNING instructor cannot delete a booked slot",
      (deletedBooked ?? []).length === 0,
      `deleted ${(deletedBooked ?? []).length} row(s)`,
    );

    const { data: movedBooked } = await instructorA
      .from("availability_slots")
      .update({ starts_at: new Date(Date.now() + 999_000_000).toISOString() })
      .eq("id", bookedSlotId)
      .select("id");
    check(
      "the OWNING instructor cannot reschedule a booked slot",
      (movedBooked ?? []).length === 0,
      `affected ${(movedBooked ?? []).length} row(s)`,
    );

    const { error: statusWrite } = await instructorA
      .from("availability_slots")
      // @ts-expect-error `status` is deliberately absent from the Update type,
      // mirroring the column grant. Forcing it proves the DB refuses too.
      .update({ status: "open" })
      .eq("id", bookedSlotId);
    check(
      "the OWNING instructor cannot reopen it by writing status",
      statusWrite !== null,
      statusWrite?.message ?? "UPDATE SUCCEEDED — column grant not enforced",
    );

    // The booking must have survived all three attempts.
    // Since Phase 2 a slot can legitimately carry several bookings — one live,
    // plus any number of 'failed' ones from abandoned checkouts. The invariant
    // is that exactly one is LIVE and it still belongs to the client.
    const stillBooked = await db
      .select()
      .from(bookings)
      .where(eq(bookings.slotId, bookedSlotId));
    const live = stillBooked.filter((b) => b.paymentStatus !== "failed");
    check(
      "the client's booking is still intact afterwards",
      live.length === 1,
      `${live.length} live of ${stillBooked.length} booking row(s) for that slot`,
    );
  }

  // -----------------------------------------------------------------------
  step("[7] Private credentials stay private");
  // -----------------------------------------------------------------------
  const probePath = `${instructorAId}/credential-verify-${Date.now()}.pdf`;
  const { error: uploadError } = await instructorA.storage
    .from(CREDENTIALS_BUCKET)
    .upload(probePath, Buffer.from("%PDF-1.4 probe"), {
      contentType: "application/pdf",
    });

  if (!uploadError) {
    const { data: clientList } = await client.storage
      .from(CREDENTIALS_BUCKET)
      .list(instructorAId);
    check(
      "a client cannot list an instructor's credential folder",
      (clientList ?? []).length === 0,
      `returned ${(clientList ?? []).length} object(s)`,
    );

    const { error: clientDownload } = await client.storage
      .from(CREDENTIALS_BUCKET)
      .download(probePath);
    check(
      "a client cannot download an instructor's credential",
      clientDownload !== null,
      clientDownload?.message ?? "DOWNLOAD SUCCEEDED — credential leaked",
    );

    const { data: adminSigned, error: adminSignError } = await adminUser.storage
      .from(CREDENTIALS_BUCKET)
      .createSignedUrl(probePath, 60);
    check(
      "an admin CAN sign an instructor's credential for review",
      adminSignError === null && Boolean(adminSigned?.signedUrl),
      adminSignError?.message ?? "signed URL issued",
    );

    await instructorA.storage.from(CREDENTIALS_BUCKET).remove([probePath]);
  } else {
    check("probe credential uploaded", false, uploadError.message);
  }

  // -----------------------------------------------------------------------
  step("[8] The admin genuinely sees everything");
  // -----------------------------------------------------------------------
  const { data: isAdminForAdmin } = await adminUser.rpc("is_admin");
  check(
    "is_admin() is true for the admin",
    isAdminForAdmin === true,
    `is_admin() -> ${String(isAdminForAdmin)}`,
  );

  // Re-read ground truth: this script books a slot in section [1], so the
  // snapshot taken at startup is stale by now.
  const [profilesNow, listingsNow, bookingsAtEnd] = await Promise.all([
    db.select().from(profiles),
    db.select().from(instructors),
    db.select().from(bookings),
  ]);

  const { count: adminProfileCount } = await adminUser
    .from("profiles")
    .select("id", { count: "exact", head: true });
  check(
    "admin sees every profile",
    adminProfileCount === profilesNow.length,
    `${adminProfileCount} of ${profilesNow.length}`,
  );

  const { count: adminBookingCount } = await adminUser
    .from("bookings")
    .select("id", { count: "exact", head: true });
  check(
    "admin sees every booking",
    adminBookingCount === bookingsAtEnd.length,
    `${adminBookingCount} of ${bookingsAtEnd.length}`,
  );

  const { count: adminListingCount } = await adminUser
    .from("instructors")
    .select("id", { count: "exact", head: true });
  check(
    "admin sees every listing, drafts included",
    adminListingCount === listingsNow.length,
    `${adminListingCount} of ${listingsNow.length}`,
  );

  // -----------------------------------------------------------------------
  step("[9] Payment figures are scoped the same way the bookings are");
  // -----------------------------------------------------------------------
  // The Phase 2 money columns ride on rows RLS already governs, so the risk is
  // not a new policy gap — it is that someone widened a select shape. Assert
  // it directly rather than assume.
  const { data: clientMoney } = await client
    .from("bookings")
    .select("id, client_id, amount_cents, application_fee_cents, payment_status");
  check(
    "a client sees payment figures only for their own bookings",
    (clientMoney ?? []).every((b) => b.client_id === clientId),
    `${clientMoney?.length ?? 0} row(s), ${(clientMoney ?? []).filter((b) => b.client_id !== clientId).length} foreign`,
  );

  const { data: instructorMoney } = await instructorA
    .from("bookings")
    .select("id, amount_cents, availability_slots!inner(instructor_id)");
  const foreignRevenue = (instructorMoney ?? []).filter(
    (b) => b.availability_slots.instructor_id !== myListingId,
  );
  check(
    "an instructor sees revenue only for their own slots",
    foreignRevenue.length === 0,
    `${instructorMoney?.length ?? 0} row(s), ${foreignRevenue.length} belonging to other instructors`,
  );

  const allMoneyRows = await db.select().from(bookings);
  check(
    "the admin sees every transaction, and the others do not",
    (clientMoney?.length ?? 0) < allMoneyRows.length &&
      (instructorMoney?.length ?? 0) < allMoneyRows.length,
    `client ${clientMoney?.length}, instructor ${instructorMoney?.length}, db ${allMoneyRows.length}`,
  );

  console.log("\n" + "=".repeat(68));
  console.log(
    failures === 0
      ? "RESULT: all checks passed — RLS holds without the proxy."
      : `RESULT: ${failures} check(s) FAILED.`,
  );
  console.log("=".repeat(68));
}

main()
  .then(async () => {
    await restoreConnect?.();
    process.exit(failures === 0 ? 0 : 1);
  })
  .catch(async (error: unknown) => {
    console.error("\nVerification crashed:", error);
    await restoreConnect?.().catch(() => {});
    process.exit(1);
  });
