import Link from "next/link"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { ChevronLeft } from "lucide-react"
import { getPublicProductBySeqId } from "@/app/actions/store"
import { formatSom, formatWeight } from "@/lib/format"
import { purityFromMetal } from "@/lib/purity"
import { AuraMark } from "@/components/shared/brand/aura-mark"
import { ThemeToggle } from "@/components/shared/theme-toggle"

/**
 * /store/[shopId]/[sku] — плоский маршрут карточки товара и QR-кодов.
 *
 * shopId — числовой seq_id магазина (или UUID для обратной совместимости).
 * sku    — латинский артикул, например RY00042.
 *
 * Маршрут намеренно плоский (/store/…), без /product/ в пути, чтобы QR-код оставался коротким и легко читался сканерами.
 */

type Params = { shopId: string; sku: string }

export const revalidate = 300

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { shopId, sku } = await params
  const product = await getPublicProductBySeqId(shopId, sku)
  return {
    title: product ? `${product.name} — GOLDUCHET` : "Изделие — GOLDUCHET",
    description: product?.description ?? "Карточка ювелирного изделия",
    openGraph: {
      title: product ? `${product.name} — GOLDUCHET` : "Изделие — GOLDUCHET",
      description: product?.description ?? "Карточка ювелирного изделия",
      type: "website",
      images: product?.images?.[0] ?? product?.image_url ?? undefined,
    },
  }
}

export default async function StoreShortProductPage({ params }: { params: Promise<Params> }) {
  const { shopId, sku } = await params
  const product = await getPublicProductBySeqId(shopId, sku)
  if (!product) notFound()

  const cover = product.images?.[0] ?? product.image_url
  // Для ссылки «Назад к витрине» используем UUID магазина (он есть всегда)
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
        {/* Фото */}
        <div className="aspect-square overflow-hidden rounded-2xl bg-muted">
          {cover ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={cover} alt={product.name} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-muted-foreground text-sm">
              Нет фото
            </div>
          )}
        </div>

        {/* Информация */}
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
            <div>
              <dt className="text-muted-foreground">Металл</dt>
              <dd>{product.metal ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Проба</dt>
              <dd>{purityFromMetal(product.metal) || "—"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Вес</dt>
              <dd>{formatWeight(product.weight)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Размер</dt>
              <dd>{product.size ?? "—"}</dd>
            </div>
            {product.stones && (
              <div className="col-span-2">
                <dt className="text-muted-foreground">Камни</dt>
                <dd>{product.stones}</dd>
              </div>
            )}
            <div>
              <dt className="text-muted-foreground">Артикул</dt>
              <dd className="font-mono text-xs">{product.sku ?? "—"}</dd>
            </div>
          </dl>

          {product.description && (
            <p className="leading-6 text-muted-foreground">{product.description}</p>
          )}
        </div>
      </section>
    </main>
  )
}
