"use client"

import { ChevronLeft, ChevronRight, LoaderCircle } from "lucide-react"
import { Button } from "@/components/shared/ui/button"

type PaginationProps = {
  currentPage: number
  totalPages: number
  onPageChange: (page: number) => void
  ariaLabel: string
  loading?: boolean
}

export function Pagination({
  currentPage,
  totalPages,
  onPageChange,
  ariaLabel,
  loading = false,
}: PaginationProps) {
  if (totalPages <= 1) return null

  return (
    <nav
      aria-label={ariaLabel}
      className="mt-8 flex flex-wrap items-center justify-center gap-2"
      aria-busy={loading}
    >
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="h-10 w-10 rounded-full"
        aria-label="Предыдущая страница"
        disabled={currentPage <= 1 || loading}
        onClick={() => onPageChange(currentPage - 1)}
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </Button>
      <div className="flex items-center gap-1">
        {getVisiblePageNumbers(currentPage, totalPages).map((page, index) =>
          typeof page === "number" ? (
            <Button
              key={page}
              type="button"
              variant={currentPage === page ? "default" : "ghost"}
              className="h-10 w-10 rounded-full p-0"
              aria-label={`Страница ${page}`}
              aria-current={currentPage === page ? "page" : undefined}
              disabled={loading}
              onClick={() => onPageChange(page)}
            >
              {page}
            </Button>
          ) : (
            <span
              key={`${page}-${index}`}
              aria-hidden="true"
              className="px-1 text-muted-foreground"
            >
              …
            </span>
          ),
        )}
      </div>
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="h-10 w-10 rounded-full"
        aria-label="Следующая страница"
        disabled={currentPage >= totalPages || loading}
        onClick={() => onPageChange(currentPage + 1)}
      >
        {loading
          ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
          : <ChevronRight className="h-4 w-4" aria-hidden="true" />}
      </Button>
    </nav>
  )
}

function getVisiblePageNumbers(currentPage: number, totalPages: number): Array<number | "ellipsis"> {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, index) => index + 1)

  const visible = new Set([1, totalPages])
  for (let page = Math.max(2, currentPage - 1); page <= Math.min(totalPages - 1, currentPage + 1); page += 1) {
    visible.add(page)
  }
  const sorted = [...visible].sort((a, b) => a - b)
  const result: Array<number | "ellipsis"> = []
  sorted.forEach((page, index) => {
    if (index > 0 && page - sorted[index - 1] > 1) result.push("ellipsis")
    result.push(page)
  })
  return result
}
