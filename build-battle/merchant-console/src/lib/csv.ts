import { merchantById } from "@/data/merchants"
import { Payment, PaymentStatus } from "@/data/types"
import { formatMoney } from "./money"

/**
 * CSV export for the payments table.
 *
 * Ops chooses the columns (NWP-101). Column names arrive from the client, so
 * they are checked against EXPORT_COLUMNS here before they reach `cell()`.
 * Card last four is left out unless it is asked for by name.
 */

export const EXPORT_COLUMNS = [
  "id",
  "created_at",
  "merchant",
  "description",
  "status",
  "method",
  "card_brand",
  "last4",
  "amount",
  "currency",
] as const

export type ExportColumn = (typeof EXPORT_COLUMNS)[number]

/** What an export contains when the client does not choose: everything but last four. */
export const DEFAULT_EXPORT_COLUMNS: readonly ExportColumn[] = EXPORT_COLUMNS.filter(
  (column) => column !== "last4",
)

function isExportColumn(value: string): value is ExportColumn {
  return (EXPORT_COLUMNS as readonly string[]).includes(value)
}

export type ParsedColumns =
  | { ok: true; columns: ExportColumn[] }
  | { ok: false; error: string }

/**
 * Parses a comma-separated `columns` param against the allowlist.
 *
 * - Absent (`null`) gives the default set, so a bare export link never
 *   includes last four.
 * - Known names come back in EXPORT_COLUMNS order whatever order they were
 *   requested in, so every export has the same layout. Duplicates collapse.
 * - An empty list or any unknown name is rejected rather than dropped: a
 *   file with a column silently missing looks complete.
 */
export function parseExportColumns(raw: string | null): ParsedColumns {
  if (raw === null) return { ok: true, columns: [...DEFAULT_EXPORT_COLUMNS] }

  const requested = raw
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean)

  if (requested.length === 0) {
    return { ok: false, error: "Choose at least one column to export." }
  }

  const unknown = requested.filter((name) => !isExportColumn(name))
  if (unknown.length > 0) {
    return { ok: false, error: "One or more requested columns do not exist." }
  }

  const wanted = new Set<string>(requested)
  return { ok: true, columns: EXPORT_COLUMNS.filter((column) => wanted.has(column)) }
}

function escapeCell(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`
  return value
}

function cell(payment: Payment, column: ExportColumn): string {
  switch (column) {
    case "id":
      return payment.id
    case "created_at":
      return payment.createdAt
    case "merchant":
      return merchantById(payment.merchantId)?.name ?? payment.merchantId
    case "description":
      return payment.description
    case "status":
      return payment.status
    case "method":
      return payment.method
    case "card_brand":
      return payment.cardBrand ?? ""
    case "last4":
      return payment.last4 ?? ""
    case "amount":
      return formatMoney(payment.amount, payment.currency)
    case "currency":
      return payment.currency
  }
}

export function toCsv(
  payments: Payment[],
  columns: readonly ExportColumn[] = EXPORT_COLUMNS,
): string {
  const header = columns.join(",")
  const rows = payments.map((payment) =>
    columns.map((column) => escapeCell(cell(payment, column))).join(","),
  )
  return [header, ...rows].join("\n")
}

export type ExportScope =
  | { scope: "all" }
  | { scope: "filtered"; status?: PaymentStatus | "all"; merchantId?: string }

/**
 * `payments-<date>.csv` with no scope; otherwise the scope goes in the name:
 * `payments-all-<date>.csv`, `payments-disputed-mch_04-<date>.csv`, or
 * `payments-filtered-<date>.csv` when no status or merchant is set.
 *
 * Only allowlisted values reach the filename: the status comes from
 * `parseFilters`, and a merchant id is used only if it exists. Free-text
 * search never does. The date is UTC.
 */
export function exportFilename(date = new Date(), scope?: ExportScope): string {
  const day = date.toISOString().slice(0, 10)
  if (!scope) return `payments-${day}.csv`
  if (scope.scope === "all") return `payments-all-${day}.csv`

  const parts: string[] = []
  if (scope.status && scope.status !== "all") parts.push(scope.status)
  if (scope.merchantId && merchantById(scope.merchantId)) parts.push(scope.merchantId)
  if (parts.length === 0) parts.push("filtered")

  return `payments-${parts.join("-")}-${day}.csv`
}
