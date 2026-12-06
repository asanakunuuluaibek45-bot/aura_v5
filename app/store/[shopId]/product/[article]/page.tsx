import Link from "next/link"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { getPublicProduct } from "@/app/actions/store"
import { formatSom, formatWeight } from "@/lib/format"
import { purityFromMetal } from "@/lib/purity"
import { MarketplaceHeader } from "@/components/public/marketplace/marketplace-header"
import { marketplaceProductInquiryHref } from "@/lib/marketplace-contacts"

type Params = { shopId: string; article: string }

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { shopId, article } = await params
  const product = await getPublicProduct(shopId, article)
  return {
    title: product ? `${product.name} — GOLDUCHET` : "Изделие — GOLDUCHET",
    description: product?.description ?? "Карточка ювелирного изделия",
  }
}

export default async function ProductPage({ params }: { params: Promise<Params> }) {
  const { shopId, article } = await params
  const product = await getPublicProduct(shopId, article)
  if (!product) notFound()

  const cover = product.images?.[0] ?? product.image_url
  const storeHref = `/store/${encodeURIComponent(product.shop_id)}`

  return (
    <main className="min-h-screen bg-background">
      <MarketplaceHeader backHref={storeHref} backLabel="Назад к витрине" />
      <section className="mx-auto grid max-w-5xl gap-8 px-5 py-10 md:grid-cols-2">
        <div className="aspect-square overflow-hidden rounded-2xl bg-muted">
          {cover && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={cover} alt={product.name} className="h-full w-full object-cover" />
          )}
        </div>
        <div className="flex flex-col justify-center gap-5">
          <div>
            <p className="text-sm text-muted-foreground">{product.shop_name ?? "Ювелирный магазин"}</p>
            <h1 className="mt-2 font-serif text-3xl text-balance">{product.name}</h1>
          </div>
          <p className="min-w-0 break-words font-mono text-xl font-semibold leading-tight text-primary [overflow-wrap:anywhere] sm:text-2xl">
            {formatSom(product.sale_price)}
          </p>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div><dt className="text-muted-foreground">Металл</dt><dd>{product.metal ?? "—"}</dd></div>
            <div><dt className="text-muted-foreground">Проба</dt><dd>{purityFromMetal(product.metal) || "—"}</dd></div>
            <div><dt className="text-muted-foreground">Вес</dt><dd>{formatWeight(product.weight)}</dd></div>
            <div><dt className="text-muted-foreground">Размер</dt><dd>{product.size ?? "—"}</dd></div>
          </dl>
          {product.description && <p className="leading-6 text-muted-foreground">{product.description}</p>}
          <a
            href={marketplaceProductInquiryHref(product.name)}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-[#25D366] px-5 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#1fb95a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25D366] focus-visible:ring-offset-2"
          >
            Уточнить наличие в WhatsApp
          </a>
          <Link
            href={storeHref}
            className="inline-flex min-h-12 w-full items-center justify-center rounded-xl border border-border bg-background px-5 py-3 text-sm font-semibold transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Перейти в магазин
          </Link>
        </div>
      </section>
    </main>
  )
}
