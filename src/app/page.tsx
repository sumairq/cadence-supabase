import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Phase 0 has no service directory (out of scope), so the entry point simply
 * routes to the seeded instructor — or to login if there's no session.
 */
export default async function Home() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data: instructor } = await supabase
    .from("instructors")
    .select("id")
    .limit(1)
    .maybeSingle();

  if (!instructor) {
    return (
      <main className="mx-auto max-w-2xl px-6 py-12">
        <h1 className="text-2xl font-semibold">No instructors yet</h1>
        <p className="mt-2 text-muted-foreground">
          Run <code className="font-mono">pnpm db:seed</code> to create one.
        </p>
      </main>
    );
  }

  redirect(`/instructors/${instructor.id}`);
}
