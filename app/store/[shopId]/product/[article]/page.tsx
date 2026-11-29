import Link from "next/link"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { ChevronLeft } from "lucide-react"
import { getPublicProduct } from "@/app/actions/store"
import { formatSom, formatWeight } from "@/lib/format"
import { purityFromMetal } from "@/lib/purity"
import { AuraMark } from "@/components/shared/brand/aura-mark"
import { ThemeToggle } from "@/components/shared/theme-toggle"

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
  const storeHref = `/store/${product.shop_id}`

  return (
    <main className="min-h-screen bg-background">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5 sm:py-4">
        <Link href={storeHref} className="flex min-w-0 items-center gap-2">
          <AuraMark className="h-7 w-7 shrink-0" />
          <span className="truncate font-serif text-lg">GOLDUCHET</span>
        </Link>
        <div className="flex shrink-0 items-center gap-2">
          <ThemeToggle className="h-9 w-9" />
          <Link
            href={storeHref}
            aria-label="Назад к витрине"
            title="Назад к витрине"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:text-foreground"
          >
            <ChevronLeft aria-hidden="true" className="h-4 w-4" />
          </Link>
        </div>
      </header>
      <section className="mx-auto grid max-w-5xl gap-8 px-5 py-10 md:grid-cols-2">
        <div className="aspect-square overflow-hidden rounded-2xl bg-muted">
          {cover && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={cover} alt={product.name} className="h-full w-full object-cover" />
          )}
        </div>
        <div className="flex flex-col justify-center gap-5">
          <div>
            <Link
              href={storeHref}
              className="inline-flex max-w-full text-sm text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
            >
              {product.shop_name ?? "Ювелирный магазин"}
            </Link>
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
        </div>
      </section>
    </main>
  )
}
