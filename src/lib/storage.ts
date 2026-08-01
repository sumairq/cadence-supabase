import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

/**
 * Upload rules, shared by the browser and the server.
 *
 * Three layers check the same thing, on purpose:
 *
 *   1. the browser, before uploading      → fast, friendly error. UX only.
 *   2. the server action, before uploading → catches a hand-crafted POST.
 *   3. storage.buckets.file_size_limit /
 *      allowed_mime_types                 → the real enforcement.
 *
 * Only (3) is authoritative. The Storage API is reachable directly with any
 * user's JWT, so an upload never has to pass through our code at all — which
 * is why the limits also live on the bucket, in migration 0008. Keep the
 * numbers below in sync with that migration.
 */

export const AVATARS_BUCKET = "avatars";
export const CREDENTIALS_BUCKET = "credentials";

const MIB = 1024 * 1024;

export type UploadRules = {
  readonly bucket: string;
  readonly maxBytes: number;
  readonly mimeTypes: readonly string[];
};

export const AVATAR_RULES: UploadRules = {
  bucket: AVATARS_BUCKET,
  maxBytes: 2 * MIB,
  mimeTypes: ["image/jpeg", "image/png", "image/webp", "image/avif"],
};

export const CREDENTIAL_RULES: UploadRules = {
  bucket: CREDENTIALS_BUCKET,
  maxBytes: 10 * MIB,
  mimeTypes: ["application/pdf", "image/jpeg", "image/png", "image/webp"],
};

/**
 * Extension is derived from the validated MIME type, never from the uploaded
 * filename. A filename is attacker-controlled and would otherwise let someone
 * store `payload.html` in a public bucket and get it served back to a browser.
 */
const EXTENSION_BY_MIME: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
  "application/pdf": "pdf",
};

export type UploadKind = "avatar" | "cover" | "credential";

export type ValidationResult =
  | { ok: true }
  | { ok: false; error: string };

function formatMib(bytes: number): string {
  return `${Math.round((bytes / MIB) * 10) / 10} MB`;
}

/**
 * Accepts the structural shape of a File rather than File itself, so the same
 * function runs in the browser (a real File) and on the server (a File from
 * FormData) without a DOM lib dependency.
 */
export function validateUpload(
  file: { size: number; type: string },
  rules: UploadRules,
): ValidationResult {
  if (file.size === 0) {
    return { ok: false, error: "That file is empty." };
  }
  if (file.size > rules.maxBytes) {
    return {
      ok: false,
      error: `That file is ${formatMib(file.size)}. The limit is ${formatMib(rules.maxBytes)}.`,
    };
  }
  // Compare the bare type: browsers may append parameters, e.g. "text/plain;charset=utf-8".
  const mime = file.type.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!rules.mimeTypes.includes(mime)) {
    return {
      ok: false,
      error: `${mime || "That file type"} isn't allowed here. Accepted: ${rules.mimeTypes.join(", ")}.`,
    };
  }
  return { ok: true };
}

/**
 * Builds the object key. The FIRST SEGMENT MUST BE THE USER'S ID — that is the
 * whole authorization check in the storage policies, so this function is the
 * only place object keys should be constructed.
 *
 * Nothing from the uploaded filename survives: the name is discarded entirely
 * and the extension comes from the MIME type, so a key can never contain a
 * path separator, `..`, or a surprising second extension.
 */
export function buildObjectPath(
  userId: string,
  kind: UploadKind,
  mimeType: string,
): string {
  const extension = EXTENSION_BY_MIME[mimeType.split(";")[0]?.trim().toLowerCase() ?? ""];
  if (!extension) {
    throw new Error(`No extension mapping for MIME type: ${mimeType}`);
  }
  return `${userId}/${kind}-${Date.now()}.${extension}`;
}

/** The `accept` attribute for a file input, so the picker matches the rules. */
export function acceptAttribute(rules: UploadRules): string {
  return rules.mimeTypes.join(",");
}

/**
 * Short-lived signed URL for a private credential.
 *
 * The credentials bucket has `public = false`, so there is no unauthenticated
 * URL for these objects — this is the only way to read one. The signature is
 * minted against the caller's session, so it only succeeds if the storage
 * SELECT policy already admits them.
 *
 * Default 60s: long enough to click through, short enough that a URL leaked
 * into a log or a referrer header is useless by the time anyone finds it.
 */
export async function createCredentialSignedUrl(
  supabase: SupabaseClient<Database>,
  objectPath: string,
  expiresInSeconds = 60,
): Promise<{ url: string } | { error: string }> {
  const { data, error } = await supabase.storage
    .from(CREDENTIALS_BUCKET)
    .createSignedUrl(objectPath, expiresInSeconds);

  if (error) return { error: error.message };
  if (!data?.signedUrl) return { error: "Could not sign that credential URL." };
  return { url: data.signedUrl };
}

/**
 * Public CDN URL for an avatar. Safe to embed and cache: the avatars bucket is
 * public by design, and nothing sensitive belongs in it.
 */
export function avatarPublicUrl(
  supabase: SupabaseClient<Database>,
  objectPath: string,
): string {
  return supabase.storage.from(AVATARS_BUCKET).getPublicUrl(objectPath).data
    .publicUrl;
}
