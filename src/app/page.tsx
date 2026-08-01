import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Entry point. Phase 1 has a real directory, so signed-in users land there
 * instead of on a single hardcoded instructor.
 */
export default async function Home() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(`/login?next=${encodeURIComponent("/instructors")}`);
  }

  redirect("/instructors");
}
