/**
 * Phase 1, Checkpoint 3 — prove the storage rules hold through the real
 * Storage API, not just in SQL.
 *
 * Run: pnpm verify:storage
 *
 * The SQL probe in the migration's review could not test two things, because
 * they live in the Storage service rather than in Postgres:
 *   - bucket-level file_size_limit and allowed_mime_types
 *   - signed URLs for the private bucket
 *
 * This does, using two real user sessions (publishable key + JWT). The secret
 * key is used only to create the test users and to clean up.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/database.types";
import {
  AVATARS_BUCKET,
  CREDENTIALS_BUCKET,
  AVATAR_RULES,
  CREDENTIAL_RULES,
  validateUpload,
  buildObjectPath,
} from "../src/lib/storage";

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

const SUPABASE_URL = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
const PUBLISHABLE_KEY = requireEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
const PASSWORD = "cadence-demo-1234";

const admin = createClient<Database>(
  SUPABASE_URL,
  requireEnv("SUPABASE_SECRET_KEY"),
  { auth: { autoRefreshToken: false, persistSession: false } },
);

async function ensureUser(email: string): Promise<string> {
  const { data: list, error: listError } = await admin.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });
  if (listError) throw listError;

  const existing = list.users.find((u) => u.email === email);
  if (existing) return existing.id;

  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  });
  if (error) throw error;
  if (!data.user) throw new Error(`createUser returned no user for ${email}`);
  return data.user.id;
}

async function signIn(email: string): Promise<Client> {
  const client = createClient<Database>(SUPABASE_URL, PUBLISHABLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error } = await client.auth.signInWithPassword({
    email,
    password: PASSWORD,
  });
  if (error) throw error;
  return client;
}

/** A tiny but structurally valid PNG. */
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function main(): Promise<void> {
  console.log("=".repeat(68));
  console.log("PHASE 1 CP3 — storage path isolation through the real API");
  console.log("=".repeat(68));

  const [aliceId, bobId] = await Promise.all([
    ensureUser("alice@cadence.dev"),
    ensureUser("bob@cadence.dev"),
  ]);
  const [alice, bob] = await Promise.all([
    signIn("alice@cadence.dev"),
    signIn("bob@cadence.dev"),
  ]);
  console.log(`\n  alice = ${aliceId}`);
  console.log(`  bob   = ${bobId}`);

  const alicePng = buildObjectPath(aliceId, "avatar", "image/png");
  const aliceCred = buildObjectPath(aliceId, "credential", "application/pdf");
  const bobCred = buildObjectPath(bobId, "credential", "application/pdf");
  const uploaded: { client: Client; bucket: string; path: string }[] = [];

  // -----------------------------------------------------------------------
  step("[1] The path helper never trusts a filename");
  // -----------------------------------------------------------------------
  check(
    "object key starts with the caller's uid",
    alicePng.startsWith(`${aliceId}/`),
    alicePng,
  );
  check(
    "extension comes from the MIME type, not the upload's name",
    alicePng.endsWith(".png") && !alicePng.includes(".."),
    alicePng,
  );

  // -----------------------------------------------------------------------
  step("[2] Own folder — uploads succeed");
  // -----------------------------------------------------------------------
  const ownAvatar = await alice.storage
    .from(AVATARS_BUCKET)
    .upload(alicePng, PNG_BYTES, { contentType: "image/png", upsert: true });
  check(
    "alice uploads an avatar to her own folder",
    ownAvatar.error === null,
    ownAvatar.error?.message ?? `stored at ${ownAvatar.data?.path}`,
  );
  if (!ownAvatar.error)
    uploaded.push({ client: alice, bucket: AVATARS_BUCKET, path: alicePng });

  for (const [label, client, path] of [
    ["alice", alice, aliceCred],
    ["bob", bob, bobCred],
  ] as const) {
    const res = await client.storage
      .from(CREDENTIALS_BUCKET)
      .upload(path, PNG_BYTES, { contentType: "application/pdf", upsert: true });
    check(
      `${label} uploads a credential to their own folder`,
      res.error === null,
      res.error?.message ?? `stored at ${res.data?.path}`,
    );
    if (!res.error)
      uploaded.push({ client, bucket: CREDENTIALS_BUCKET, path });
  }

  // -----------------------------------------------------------------------
  step("[3] Another user's folder — rejected by the storage policy");
  // -----------------------------------------------------------------------
  const intoBobsFolder = await alice.storage
    .from(AVATARS_BUCKET)
    .upload(`${bobId}/hijacked.png`, PNG_BYTES, { contentType: "image/png" });
  check(
    "alice cannot upload into bob's avatars folder",
    intoBobsFolder.error !== null,
    intoBobsFolder.error?.message ?? "UPLOAD SUCCEEDED — policy not enforced",
  );

  const atRoot = await alice.storage
    .from(AVATARS_BUCKET)
    .upload(`rootfile-${Date.now()}.png`, PNG_BYTES, { contentType: "image/png" });
  check(
    "alice cannot upload to the bucket root",
    atRoot.error !== null,
    atRoot.error?.message ?? "UPLOAD SUCCEEDED — root object belongs to nobody",
  );

  // -----------------------------------------------------------------------
  step("[4] Bucket-level limits — enforced by the Storage API itself");
  // -----------------------------------------------------------------------
  const oversize = Buffer.alloc(AVATAR_RULES.maxBytes + 1024, 0);
  const tooBig = await alice.storage
    .from(AVATARS_BUCKET)
    .upload(`${aliceId}/oversize-${Date.now()}.png`, oversize, {
      contentType: "image/png",
    });
  check(
    "a file over the bucket's 2 MiB limit is rejected server-side",
    tooBig.error !== null,
    tooBig.error?.message ?? "UPLOAD SUCCEEDED — size limit not enforced",
  );

  const wrongMime = await alice.storage
    .from(AVATARS_BUCKET)
    .upload(`${aliceId}/script-${Date.now()}.html`, Buffer.from("<h1>hi</h1>"), {
      contentType: "text/html",
    });
  check(
    "a disallowed MIME type is rejected server-side",
    wrongMime.error !== null,
    wrongMime.error?.message ?? "UPLOAD SUCCEEDED — MIME allow-list not enforced",
  );

  check(
    "the client-side validator agrees with the bucket on size",
    validateUpload({ size: AVATAR_RULES.maxBytes + 1, type: "image/png" }, AVATAR_RULES).ok === false,
    "validateUpload rejects an oversize file before any request is made",
  );
  check(
    "the client-side validator agrees with the bucket on MIME",
    validateUpload({ size: 100, type: "text/html" }, AVATAR_RULES).ok === false,
    "validateUpload rejects text/html for the avatars bucket",
  );

  // -----------------------------------------------------------------------
  step("[5] Private bucket — cross-user reads are blocked");
  // -----------------------------------------------------------------------
  const stolenDownload = await alice.storage
    .from(CREDENTIALS_BUCKET)
    .download(bobCred);
  check(
    "alice cannot download bob's credential",
    stolenDownload.error !== null,
    stolenDownload.error?.message ?? "DOWNLOAD SUCCEEDED — credential leaked",
  );

  const stolenSign = await alice.storage
    .from(CREDENTIALS_BUCKET)
    .createSignedUrl(bobCred, 60);
  check(
    "alice cannot mint a signed URL for bob's credential",
    stolenSign.error !== null || !stolenSign.data?.signedUrl,
    stolenSign.error?.message ?? "SIGNING SUCCEEDED — signed URL is not scoped",
  );

  const aliceList = await alice.storage.from(CREDENTIALS_BUCKET).list(bobId);
  const listedNames = (aliceList.data ?? []).map((o) => o.name);
  check(
    "alice listing bob's credential folder returns nothing",
    listedNames.length === 0,
    aliceList.error
      ? `errored: ${aliceList.error.message}`
      : `returned [${listedNames.join(", ")}]`,
  );

  // -----------------------------------------------------------------------
  step("[6] Private bucket — the owner's signed URL works and expires");
  // -----------------------------------------------------------------------
  const ownSign = await alice.storage
    .from(CREDENTIALS_BUCKET)
    .createSignedUrl(aliceCred, 60);
  check(
    "alice can mint a signed URL for her own credential",
    ownSign.error === null && Boolean(ownSign.data?.signedUrl),
    ownSign.error?.message ?? "signed URL issued",
  );

  if (ownSign.data?.signedUrl) {
    const signedFetch = await fetch(ownSign.data.signedUrl);
    check(
      "the signed URL returns the file bytes with no auth header",
      signedFetch.ok,
      `HTTP ${signedFetch.status}`,
    );

    // Same object, no signature: the bucket is private, so this must fail.
    const unsigned = ownSign.data.signedUrl.split("?")[0] ?? "";
    const unsignedFetch = await fetch(unsigned);
    check(
      "the same URL without its signature is refused",
      !unsignedFetch.ok,
      `HTTP ${unsignedFetch.status}`,
    );
  }

  const publicUrl = alice.storage.from(AVATARS_BUCKET).getPublicUrl(alicePng)
    .data.publicUrl;
  const publicFetch = await fetch(publicUrl);
  check(
    "an avatar is readable from its public URL with no session",
    publicFetch.ok,
    `HTTP ${publicFetch.status} — ${publicUrl.split("/").slice(-2).join("/")}`,
  );

  // -----------------------------------------------------------------------
  step("[7] Deletion is owner-only");
  // -----------------------------------------------------------------------
  const stolenDelete = await alice.storage
    .from(CREDENTIALS_BUCKET)
    .remove([bobCred]);
  const deletedSomething = (stolenDelete.data ?? []).length > 0;
  check(
    "alice deleting bob's credential removes nothing",
    !deletedSomething,
    stolenDelete.error
      ? `errored: ${stolenDelete.error.message}`
      : `removed ${(stolenDelete.data ?? []).length} object(s)`,
  );

  const bobStillThere = await bob.storage
    .from(CREDENTIALS_BUCKET)
    .download(bobCred);
  check(
    "bob's credential is still there afterwards",
    bobStillThere.error === null,
    bobStillThere.error?.message ?? "downloaded successfully",
  );

  // -----------------------------------------------------------------------
  step("[8] Clean up");
  // -----------------------------------------------------------------------
  for (const item of uploaded) {
    const { error } = await item.client.storage
      .from(item.bucket)
      .remove([item.path]);
    console.log(`  ${error ? `FAILED ${item.path}: ${error.message}` : `removed ${item.path}`}`);
  }

  console.log("\n" + "=".repeat(68));
  console.log(
    failures === 0
      ? "RESULT: all checks passed — storage isolation holds via the real API."
      : `RESULT: ${failures} check(s) FAILED.`,
  );
  console.log("=".repeat(68));
  console.log(`\n(credential rules: ${CREDENTIAL_RULES.maxBytes} bytes, ${CREDENTIAL_RULES.mimeTypes.join("/")})`);
}

main()
  .then(() => process.exit(failures === 0 ? 0 : 1))
  .catch((error: unknown) => {
    console.error("\nVerification crashed:", error);
    process.exit(1);
  });
