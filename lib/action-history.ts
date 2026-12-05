import type { CashOperation, MetalRate, Product, Sale } from "@/lib/types"

export const ACTION_HISTORY_LIMIT = 50
export const ACTION_HISTORY_PAGE_SIZE = 10

export type ActionEntityType = "product" | "metal_rate" | "product_create" | "sale" | "cash_operation"

/** Records whose undo removes a created entity instead of restoring edited fields. */
export const REMOVAL_ENTITY_TYPES = ["product_create", "sale", "cash_operation"] as const
export type RemovalEntityType = (typeof REMOVAL_ENTITY_TYPES)[number]
export function isRemovalEntity(type: ActionEntityType): type is RemovalEntityType {
  return (REMOVAL_ENTITY_TYPES as readonly string[]).includes(type)
}
/**
 * Undo of sales, cash movements, rates and product creation (a hard delete) is
 * administrator-only (enforced in undo_action, migration 036). Undoing a card
 * edit that touched prices is checked by the database per employee.
 */
export function requiresAdminUndo(type: ActionEntityType) {
  return type === "metal_rate" || type === "sale" || type === "cash_operation" || type === "product_create"
}

/** Public metadata only: the database never grants browser access to snapshots. */
export type ActionHistoryItem = {
  id: string
  shop_id: string
  entity_type: ActionEntityType
  entity_id: string
  created_at: string
  employee_id: string | null
  employee_name: string
  description: string
  status: "active" | "undone"
  undone_at: string | null
  undone_by: string | null
}

export type UndoEditResult =
  | { entity_type: "product"; record: Product }
  | { entity_type: "metal_rate"; record: MetalRate }

export type UndoRemovalResult = {
  entity_type: RemovalEntityType
  removed_id: string
  shop_id: string
  removed_record: Product | Sale | CashOperation
  /** Products returned to stock by a cancelled sale. */
  restored_products: Product[]
  /** Cash entries created together with a cancelled sale. */
  removed_cash_operations: CashOperation[]
}

export type UndoActionResult = UndoEditResult | UndoRemovalResult
export const SECURITY_AUDIT_PAGE_SIZE = 20

/**
 * One row of security_audit_log (migration 036): an UPDATE or DELETE of a sale,
 * return, cash operation or a product's money/stock fields. Admin-only.
 * via = "direct": the row was written through the API under the employee's
 * own rights; "rpc": by an application operation (sale, return, undo…).
 */
export type SecurityAuditEntry = {
  id: number
  table_name: "sales" | "sale_returns" | "cash_operations" | "products"
  row_id: string | null
  operation: "UPDATE" | "DELETE"
  via: "direct" | "rpc"
  changed_fields: string[]
  /** The record as it was: product name and SKU, receipt date and total… */
  subject: string | null
  old_values: Record<string, unknown> | null
  new_values: Record<string, unknown> | null
  actor_name: string
  actor_role: string | null
  created_at: string
}
