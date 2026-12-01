import type { MetadataRoute } from "next"
import { getPublicShops } from "@/app/actions/shops"

const SITE_URL = "https://www.golduchet.com"

export const dynamic = "force-dynamic"

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const shops = await getPublicShops()

  return [
    { url: `${SITE_URL}/`, changeFrequency: "daily", priority: 1 },
    { url: `${SITE_URL}/for-shops`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${SITE_URL}/privacy`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${SITE_URL}/terms`, changeFrequency: "yearly", priority: 0.2 },
    ...shops.map(({ shop_id }) => ({
      url: `${SITE_URL}/store/${encodeURIComponent(shop_id)}`,
      changeFrequency: "daily" as const,
      priority: 0.6,
    })),
  ]
}
