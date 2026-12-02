import { describe, expect, it } from "vitest"
import { Payment } from "@/data/types"
import {
  DEFAULT_EXPORT_COLUMNS,
  EXPORT_COLUMNS,
  exportFilename,
  parseExportColumns,
  toCsv,
} from "./csv"

/**
 * The export is the file ops hands to a merchant, so a broken cell is a
 * support ticket rather than a stack trace. These tests pin the escaping and
 * the column contract; NWP-101 changes which columns ship, not how a cell is
 * written, and these should still pass afterwards.
 */

const payment: Payment = {
  id: "pay_0001",
  merchantId: "mch_01",
  amount: 25000,
  currency: "USD",
  status: "captured",
  method: "card",
  cardBrand: "visa",
  last4: "4242",
  createdAt: "2026-03-14T10:15:00.000Z",
  description: "Order 1180",
}

describe("toCsv", () => {
  it("writes a header row followed by one row per payment", () => {
    const lines = toCsv([payment]).split("\n")
    expect(lines).toHaveLength(2)
    expect(lines[0]).toBe(EXPORT_COLUMNS.join(","))
  })

  it("writes only the requested columns, in the order given", () => {
    expect(toCsv([payment], ["id", "amount"])).toBe(
      ["id,amount", "pay_0001,$250.00"].join("\n"),
    )
  })

  it("quotes cells containing a comma, so amounts do not split", () => {
    const large = { ...payment, amount: 123456789 }
    expect(toCsv([large], ["amount"])).toBe(['amount', '"$1,234,567.89"'].join("\n"))
  })

  it("doubles embedded quotes rather than dropping them", () => {
    const quoted = { ...payment, description: 'Order "rush"' }
    expect(toCsv([quoted], ["description"])).toBe(
      ["description", '"Order ""rush"""'].join("\n"),
    )
  })

  it("keeps a newline inside a description in one quoted cell", () => {
    const multiline = { ...payment, description: "Order 1180\nsecond line" }
    const body = toCsv([multiline], ["description"]).split("\n").slice(1).join("\n")
    expect(body).toBe('"Order 1180\nsecond line"')
  })

  it("resolves the merchant name, and falls back to the id when unknown", () => {
    expect(toCsv([payment], ["merchant"])).toContain("Lumen Coffee Roasters")
    const orphan = { ...payment, merchantId: "mch_missing" }
    expect(toCsv([orphan], ["merchant"])).toContain("mch_missing")
  })

  it("writes an empty cell for a payment with no card", () => {
    const bank: Payment = {
      ...payment,
      method: "bank_transfer",
      cardBrand: null,
      last4: null,
    }
    expect(toCsv([bank], ["card_brand", "last4"])).toBe(
      ["card_brand,last4", ","].join("\n"),
    )
  })

  it("emits a header even with no rows", () => {
    expect(toCsv([], ["id"])).toBe("id")
  })
})

describe("parseExportColumns", () => {
  it("returns a subset of columns in EXPORT_COLUMNS order, not request order", () => {
    const parsed = parseExportColumns("amount,id,currency")
    expect(parsed).toEqual({ ok: true, columns: ["id", "amount", "currency"] })
    if (!parsed.ok) throw new Error("expected columns to parse")
    expect(toCsv([payment], parsed.columns)).toBe(
      ["id,amount,currency", "pay_0001,$250.00,USD"].join("\n"),
    )
  })

  it("trims whitespace and collapses duplicates", () => {
    expect(parseExportColumns(" amount , id,amount ")).toEqual({
      ok: true,
      columns: ["id", "amount"],
    })
  })

  it("excludes card last four by default when no columns are requested", () => {
    const parsed = parseExportColumns(null)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.columns).toEqual([...DEFAULT_EXPORT_COLUMNS])
    expect(parsed.columns).not.toContain("last4")
    expect(parsed.columns).toHaveLength(EXPORT_COLUMNS.length - 1)

    const [header, row] = toCsv([payment], parsed.columns).split("\n")
    expect(header.split(",")).not.toContain("last4")
    expect(row).not.toContain("4242")
  })

  it("includes last four only when it is asked for by name", () => {
    expect(parseExportColumns("id,last4")).toEqual({
      ok: true,
      columns: ["id", "last4"],
    })
  })

  it("rejects an empty selection rather than producing an empty file", () => {
    expect(parseExportColumns("").ok).toBe(false)
    expect(parseExportColumns(" , ,").ok).toBe(false)
  })

  it("rejects unknown column names instead of silently dropping them", () => {
    expect(parseExportColumns("pan").ok).toBe(false)
    expect(parseExportColumns("id,evil").ok).toBe(false)
    expect(parseExportColumns("ID").ok).toBe(false)
  })
})

describe("exportFilename", () => {
  it("stamps the UTC date, so two exports on the same day collide by design", () => {
    expect(exportFilename(new Date("2026-03-14T23:00:00.000Z"))).toBe(
      "payments-2026-03-14.csv",
    )
  })

  const day = new Date("2026-08-13T12:00:00.000Z")

  it("names an all-payments export as such", () => {
    expect(exportFilename(day, { scope: "all" })).toBe("payments-all-2026-08-13.csv")
  })

  it("puts the filtered status in the name", () => {
    expect(exportFilename(day, { scope: "filtered", status: "disputed" })).toBe(
      "payments-disputed-2026-08-13.csv",
    )
  })

  it("adds the merchant id when it is a known merchant", () => {
    expect(
      exportFilename(day, { scope: "filtered", status: "disputed", merchantId: "mch_01" }),
    ).toBe("payments-disputed-mch_01-2026-08-13.csv")
  })

  it("leaves out a merchant id that does not exist", () => {
    expect(
      exportFilename(day, {
        scope: "filtered",
        status: "captured",
        merchantId: 'x"; evil.exe',
      }),
    ).toBe("payments-captured-2026-08-13.csv")
  })

  it("falls back to 'filtered' when no status or merchant is set", () => {
    expect(exportFilename(day, { scope: "filtered", status: "all" })).toBe(
      "payments-filtered-2026-08-13.csv",
    )
  })
})
