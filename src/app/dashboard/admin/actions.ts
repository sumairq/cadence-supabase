"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "../instructor/actions";

/**
 * Admin mutations.
 *
 * Publishing is the one thing no `authenticated` role can do directly:
 * `is_published` appears in no column grant, so even instructors_update_admin
 * cannot write it. It goes through set_instructor_published(), a SECURITY
 * DEFINER function that re-checks is_admin() in SQL.
 *
 * That re-check is the actual guard. This action's own caller check only
 * shapes the error message — the RPC returns 'forbidden' to a non-admin no
 * matter how it is invoked.
 */
export async function setPublishedAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const instructorId = formData.get("instructorId");
  const published = formData.get("published");

  if (typeof instructorId !== "string" || instructorId === "") {
    return { error: "No listing selected.", notice: null };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_instructor_published", {
    p_instructor_id: instructorId,
    p_published: published === "true",
  });

  if (error) return { error: error.message, notice: null };

  revalidatePath("/dashboard/admin");
  revalidatePath("/instructors");

  // Exhaustive over the function's documented return values.
  switch (data) {
    case "ok":
      return {
        error: null,
        notice: published === "true" ? "Listing published." : "Listing unpublished.",
      };
    case "forbidden":
      return { error: "Only admins can publish listings.", notice: null };
    case "not_found":
      return { error: "That listing no longer exists.", notice: null };
    case "incomplete_listing":
      return {
        error:
          "That listing needs a category and an hourly rate before it can go live.",
        notice: null,
      };
    default:
      return { error: `Unexpected result: ${String(data)}`, notice: null };
  }
}
