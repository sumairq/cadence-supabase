/**
 * Phase 1, Checkpoint 1 — prove the signup trigger normalises every identity
 * shape into the same profiles row.
 *
 * Run: pnpm verify:oauth
 *
 * We cannot drive a real Google consent screen from a script, but the only
 * thing that differs between an OAuth signup and an email signup, as far as
 * our database is concerned, is the shape of auth.users.raw_user_meta_data.
 * So we insert users carrying each shape and compare what handle_new_user()
 * produced:
 *
 *   [A] email/password — our form writes { full_name }
 *   [B] Google         — writes { name, picture, iss, sub, ... }, no full_name
 *   [C] no metadata    — must still create a profile, and must NOT fail signup
 *   [D] blank metadata — { full_name: "  " } must land as NULL, not ""
 *
 * All four must produce a row with the same columns populated by the same
 * rules. Test users are deleted at the end.
 */
import { createClient } from "@supabase/supabase-js";
import { inArray } from "drizzle-orm";
import { db } from "../src/db";
import { profiles } from "../src/db/schema";
import type { Database } from "../src/lib/supabase/database.types";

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

const admin = createClient<Database>(
  requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
  requireEnv("SUPABASE_SECRET_KEY"),
  { auth: { autoRefreshToken: false, persistSession: false } },
);

const NAME = "Grace Hopper";
const PICTURE = "https://lh3.googleusercontent.com/a/example=s96-c";

/** The metadata each provider actually writes to auth.users. */
const CASES = [
  {
    key: "A-email",
    label: "email/password signup (our form)",
    metadata: { full_name: NAME },
    expectName: NAME,
    expectAvatar: null,
  },
  {
    key: "B-google",
    label: "Google OAuth signup",
    // Shape Google returns. Note: no `full_name`, no `avatar_url`.
    metadata: {
      iss: "https://accounts.google.com",
      sub: "104283958372910283746",
      name: NAME,
      picture: PICTURE,
      email_verified: true,
      provider_id: "104283958372910283746",
    },
    expectName: NAME,
    expectAvatar: PICTURE,
  },
  {
    key: "C-bare",
    label: "no metadata at all",
    metadata: {},
    expectName: null,
    expectAvatar: null,
  },
  {
    key: "D-blank",
    label: "whitespace-only name",
    metadata: { full_name: "   ", avatar_url: "" },
    expectName: null,
    expectAvatar: null,
  },
] as const;

async function main(): Promise<void> {
  console.log("=".repeat(68));
  console.log("PHASE 1 CP1 — OAuth and email signups land in profiles identically");
  console.log("=".repeat(68));

  const stamp = Date.now();
  const created: { key: string; id: string; email: string }[] = [];

  try {
    console.log("\n[1] Insert one auth user per identity shape");
    for (const testCase of CASES) {
      const email = `trigger-${testCase.key.toLowerCase()}-${stamp}@cadence.dev`;
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password: `probe-${stamp}`,
        email_confirm: true,
        user_metadata: testCase.metadata,
      });

      // The signup itself must survive whatever the metadata looks like.
      check(
        `signup succeeded — ${testCase.label}`,
        error === null && data.user !== null,
        error ? `createUser errored: ${error.message}` : `user ${data.user?.id}`,
      );
      if (data.user) created.push({ key: testCase.key, id: data.user.id, email });
    }

    console.log("\n[2] Compare the profiles rows the trigger produced");
    const ids = created.map((u) => u.id);
    const rows = ids.length
      ? await db.select().from(profiles).where(inArray(profiles.id, ids))
      : [];
    const byId = new Map(rows.map((r) => [r.id, r]));

    for (const testCase of CASES) {
      const user = created.find((u) => u.key === testCase.key);
      const row = user ? byId.get(user.id) : undefined;

      check(
        `profile row exists — ${testCase.label}`,
        row !== undefined,
        row ? `id=${row.id}` : "no profiles row was created",
      );
      if (!row) continue;

      check(
        `full_name normalised — ${testCase.label}`,
        row.fullName === testCase.expectName,
        `got ${JSON.stringify(row.fullName)}, expected ${JSON.stringify(testCase.expectName)}`,
      );
      check(
        `avatar_url normalised — ${testCase.label}`,
        row.avatarUrl === testCase.expectAvatar,
        `got ${JSON.stringify(row.avatarUrl)}, expected ${JSON.stringify(testCase.expectAvatar)}`,
      );
      check(
        `role defaults to client — ${testCase.label}`,
        row.role === "client",
        `role=${row.role}`,
      );
    }

    console.log("\n[3] The two real-world paths are indistinguishable");
    const emailRow = byId.get(created.find((u) => u.key === "A-email")?.id ?? "");
    const googleRow = byId.get(created.find((u) => u.key === "B-google")?.id ?? "");
    check(
      "email and Google users carry the same name and role",
      emailRow?.fullName === googleRow?.fullName &&
        emailRow?.role === googleRow?.role,
      `email=(${emailRow?.fullName}, ${emailRow?.role}) google=(${googleRow?.fullName}, ${googleRow?.role})`,
    );
    check(
      "only Google supplied an avatar, and it came through verbatim",
      emailRow?.avatarUrl === null && googleRow?.avatarUrl === PICTURE,
      `email avatar=${JSON.stringify(emailRow?.avatarUrl)} google avatar=${JSON.stringify(googleRow?.avatarUrl)}`,
    );
  } finally {
    console.log("\n[4] Clean up test users");
    for (const user of created) {
      const { error } = await admin.auth.admin.deleteUser(user.id);
      // profiles.id FKs auth.users ON DELETE CASCADE, so the profile goes too.
      console.log(`  ${error ? `FAILED ${user.email}: ${error.message}` : `deleted ${user.email}`}`);
    }
  }

  console.log("\n" + "=".repeat(68));
  console.log(
    failures === 0
      ? "RESULT: all checks passed — every provider lands identically."
      : `RESULT: ${failures} check(s) FAILED.`,
  );
  console.log("=".repeat(68));
}

main()
  .then(() => process.exit(failures === 0 ? 0 : 1))
  .catch((error: unknown) => {
    console.error("\nVerification crashed:", error);
    process.exit(1);
  });
