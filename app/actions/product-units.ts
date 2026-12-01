"use server"

import { getRequestCrmContext } from "@/lib/supabase/request-context"

/**
 * Returns the store's product-card units recorded since the measurement
 * migration was installed. RLS limits the count to the active shop.
 */
export async function getProductUnitUsageCount(): Promise<number | null> {
  try {
    const { supabase, user, profile, shopId } = await getRequestCrmContext()
    if (!user || profile?.status !== "approved" || !shopId) return null

    const { data: reset, error: resetError } = await supabase
      .from("product_unit_counter_resets")
      .select("reset_at")
      .eq("shop_id", shopId)
      .maybeSingle()
    if (resetError) {
      console.warn("[product-unit-usage] Counter reset state is not available:", resetError.code)
      return null
    }

    let query = supabase
      .from("product_unit_usage")
      .select("product_id", { count: "exact", head: true })
      .eq("shop_id", shopId)
    if (reset?.reset_at) query = query.gt("created_at", reset.reset_at)
    const { count, error } = await query

    if (error) {
      console.warn("[product-unit-usage] Count is not available:", error.code)
      return null
    }
    return count ?? 0
  } catch (error) {
    console.warn("[product-unit-usage] Count is not available:", error instanceof Error ? error.message : "unknown")
    return null
  }
}
