import { filterPayments, parseFilters, sortPayments } from "@/data/queries"
import { exportFilename, parseExportColumns, toCsv } from "@/lib/csv"
import { NextRequest } from "next/server"

const SCOPES = ["filtered", "all"] as const
type Scope = (typeof SCOPES)[number]

function badRequest(message: string) {
  return Response.json({ error: message }, { status: 400 })
}

/**
 * Exports the payments table as CSV.
 *
 * Query params, on top of the usual filters:
 * - `columns`: comma-separated, checked against EXPORT_COLUMNS. Absent means
 *   every column except last four; empty or unknown names are a 400.
 * - `scope`: `filtered` (default) uses the request's filters; `all` ignores
 *   them and exports every payment, newest first.
 *
 * Rows always come from the shared query builder, unpaginated.
 */
export function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams

  const columns = parseExportColumns(params.get("columns"))
  if (!columns.ok) return badRequest(columns.error)

  const rawScope = params.get("scope") ?? "filtered"
  if (!SCOPES.includes(rawScope as Scope)) {
    return badRequest("Scope must be \"filtered\" or \"all\".")
  }
  const scope = rawScope as Scope

  const filters = parseFilters(scope === "all" ? new URLSearchParams() : params)
  const rows = sortPayments(
    filterPayments(filters),
    filters.sort,
    filters.direction,
  )

  const filename = exportFilename(
    new Date(),
    scope === "all"
      ? { scope: "all" }
      : { scope: "filtered", status: filters.status, merchantId: filters.merchantId },
  )

  return new Response(toCsv(rows, columns.columns), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
    },
  })
}
