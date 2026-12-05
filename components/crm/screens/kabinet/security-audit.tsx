"use client"

import { useCallback, useRef, useState } from "react"
import { ChevronDown, ChevronRight, Loader2, RefreshCw, ShieldAlert } from "lucide-react"
import { getSecurityAuditPage } from "@/app/actions/action-history"
import type { SecurityAuditEntry } from "@/lib/action-history"
import { Badge } from "@/components/shared/ui/badge"
import { Button } from "@/components/shared/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/shared/ui/card"
import { HelpDisclosure } from "./help-disclosure"

const TABLE_LABEL: Record<SecurityAuditEntry["table_name"], string> = {
  sales: "Продажа",
  sale_returns: "Возврат",
  cash_operations: "Касса",
  products: "Товар",
}

const FIELD_LABEL: Record<string, string> = {
  total: "Сумма",
  amount: "Сумма",
  amount_cash: "Наличные",
  amount_electronic: "Безнал",
  payment_method: "Способ оплаты",
  profit: "Прибыль",
  cost: "Себестоимость",
  items: "Позиции",
  reason: "Причина",
  type: "Тип",
  deleted_at: "Удалено",
  status: "Статус",
  weight: "Вес",
  metal: "Металл",
  purchase_price: "Оптовая цена",
  price_per_gram_purchase: "Оптовая за грамм",
  purchase_price_visible: "Цена продажи",
  price_per_gram_purchase_visible: "Цена продажи за грамм",
  sale_price: "Цена на этикетку",
  price_per_gram_sale: "Этикетка за грамм",
  current_location_shop_id: "Филиал",
  credit_due_date: "Срок долга",
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit",
    timeZone: "Asia/Bishkek",
  }).format(new Date(value))
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—"
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  if (typeof value === "string") return value.length > 60 ? `${value.slice(0, 60)}…` : value
  const json = JSON.stringify(value)
  return json.length > 60 ? `${json.slice(0, 60)}…` : json
}

function deletedSubject(entry: SecurityAuditEntry): string {
  const old = entry.old_values ?? {}
  const name = old.name ?? old.item_name ?? old.reason
  const sum = old.total ?? old.amount
  return [name, sum != null ? `${formatValue(sum)} с` : null].filter(Boolean).map(String).join(" · ") || "запись"
}

/** Read-only, admin-only log of changes to money and stock (migration 036). */
export function SecurityAudit() {
  const [rows, setRows] = useState<SecurityAuditEntry[]>([])
  const [expanded, setExpanded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const nextPage = useRef(0)
  const requestId = useRef(0)

  const load = useCallback(async (reset: boolean) => {
    const id = ++requestId.current
    const page = reset ? 0 : nextPage.current
    setLoading(true)
    setError(null)
    try {
      if (!navigator.onLine) throw new Error("Для загрузки журнала нужен интернет.")
      const result = await getSecurityAuditPage(page)
      if (id !== requestId.current) return
      setRows((previous) => (reset ? result.items : [...previous, ...result.items]))
      setHasMore(result.hasMore)
      nextPage.current = page + 1
    } catch (e) {
      if (id === requestId.current) setError(e instanceof Error ? e.message : "Не удалось загрузить журнал")
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }, [])

  const toggle = () => {
    const next = !expanded
    setExpanded(next)
    if (next && rows.length === 0) void load(true)
  }

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <CardTitle className="text-base">
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls="security-audit-content"
              onClick={toggle}
              className="flex w-full items-center gap-2 rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {expanded
                ? <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
              <ShieldAlert className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span>Журнал безопасности</span>
            </button>
          </CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            Изменения и удаления продаж, возвратов, кассы и цен · видит только администратор
          </p>
        </div>
        {expanded && (
          <Button variant="outline" size="sm" disabled={loading} onClick={() => void load(true)}>
            {loading ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            Обновить
          </Button>
        )}
      </CardHeader>
      <CardContent id="security-audit-content" hidden={!expanded}>
        {expanded && (
          <>
            <div className="mb-4">
              <HelpDisclosure label="Пояснение к журналу безопасности">
                Записи нельзя удалить или исправить. «В обход кассы» — продажу, возврат или кассовую
                операцию изменили напрямую, а не обычной операцией приложения; так может сделать только
                администратор. Обычные правки карточек товаров по-прежнему видны в истории действий.
              </HelpDisclosure>
            </div>
            {error && <p role="alert" className="mb-3 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
            {rows.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {loading ? "Загрузка журнала…" : error ? "Журнал недоступен" : "Записей пока нет"}
              </p>
            ) : (
              <ul className="divide-y divide-border rounded-lg border border-border" aria-busy={loading}>
                {rows.map((entry) => {
                  const bypass = entry.via === "direct" && entry.table_name !== "products"
                  return (
                    <li key={entry.id} className="p-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">
                          {TABLE_LABEL[entry.table_name] ?? entry.table_name}:{" "}
                          {entry.operation === "DELETE" ? "удаление" : "изменение"}
                        </span>
                        {bypass && <Badge variant="destructive">В обход кассы</Badge>}
                        <span className="ml-auto text-xs text-muted-foreground">{formatTime(entry.created_at)}</span>
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {entry.actor_name}
                        {entry.via === "rpc" ? " · операция приложения" : ""}
                      </p>
                      {entry.operation === "DELETE" ? (
                        <p className="mt-1 text-xs">{deletedSubject(entry)}</p>
                      ) : (
                        <ul className="mt-1 space-y-0.5 text-xs">
                          {entry.changed_fields.map((field) => (
                            <li key={field} className="break-words">
                              <span className="text-muted-foreground">{FIELD_LABEL[field] ?? field}: </span>
                              <span className="line-through opacity-70">{formatValue(entry.old_values?.[field])}</span>
                              {" → "}
                              <span className="font-mono">{formatValue(entry.new_values?.[field])}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
            {hasMore && (
              <Button className="mt-3 w-full" variant="outline" size="sm" disabled={loading} onClick={() => void load(false)}>
                {loading ? <Loader2 className="animate-spin" /> : null}
                Показать ещё
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
