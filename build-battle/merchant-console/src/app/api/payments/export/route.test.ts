import { describe, expect, it } from "vitest"
import { NextRequest } from "next/server"
import { filterPayments, parseFilters } from "@/data/queries"
import { EXPORT_COLUMNS } from "@/lib/csv"
import { GET } from "./route"

/**
 * The export route is the boundary where client input meets the file ops
 * hands to a merchant, so the validation and the defaults are pinned here.
 */

const call = (query = "") =>
  GET(new NextRequest(`http://localhost/api/payments/export${query}`))

const header = (csv: string) => csv.split("\n")[0].split(",")

/** Payment ids in the file. Ids carry no commas or newlines, so lines are safe to split. */
const ids = (csv: string) => csv.split("\n").slice(1)

const expectedIds = (query: string) =>
  filterPayments(parseFilters(new URLSearchParams(query))).map((p) => p.id)

describe("GET /api/payments/export", () => {
  it("leaves out card last four when no columns are requested", async () => {
    const res = await call()
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8")

    const csv = await res.text()
    expect(header(csv)).toEqual(EXPORT_COLUMNS.filter((c) => c !== "last4"))
  })

  it("includes last four only when it is asked for by name", async () => {
    const csv = await (await call("?columns=id,last4")).text()
    expect(header(csv)).toEqual(["id", "last4"])
  })

  it("exports only the requested columns, in file order", async () => {
    const csv = await (await call("?columns=amount,id")).text()
    expect(header(csv)).toEqual(["id", "amount"])
  })

  it.each([
    ["an unknown column", "?columns=pan"],
    ["one unknown among known columns", "?columns=id,evil"],
    ["a column in the wrong case", "?columns=ID"],
    ["an empty selection", "?columns="],
    ["only separators", "?columns=,,"],
  ])("returns 400 with a message for %s", async (_label, query) => {
    const res = await call(query)
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(typeof body.error).toBe("string")
    expect(body.error.length).toBeGreaterThan(0)
  })

  it("returns 400 for a scope that is not allowlisted", async () => {
    const res = await call("?scope=everything")
    expect(res.status).toBe(400)
    expect(typeof (await res.json()).error).toBe("string")
  })

  it("honors the filters when the scope is filtered, which is the default", async () => {
    const query = "status=disputed"
    const expected = expectedIds(query)
    expect(expected.length).toBeGreaterThan(0)

    for (const suffix of ["", "&scope=filtered"]) {
      const csv = await (await call(`?columns=id&${query}${suffix}`)).text()
      expect(ids(csv)).toHaveLength(expected.length)
      expect(new Set(ids(csv))).toEqual(new Set(expected))
    }
  })

  it("exports every payment when the scope is all, ignoring the filters", async () => {
    const everything = expectedIds("")
    const filtered = expectedIds("status=disputed")
    expect(everything.length).toBeGreaterThan(filtered.length)

    const csv = await (
      await call("?columns=id&scope=all&status=disputed&merchantId=mch_01")
    ).text()
    expect(ids(csv)).toHaveLength(everything.length)
    expect(new Set(ids(csv))).toEqual(new Set(everything))
  })

  it("does not paginate the file", async () => {
    const csv = await (await call("?columns=id&page=2")).text()
    expect(ids(csv)).toHaveLength(expectedIds("").length)
  })

  describe("filename", () => {
    const disposition = async (query: string) =>
      (await call(query)).headers.get("content-disposition")
    const today = new Date().toISOString().slice(0, 10)

    it("names an all-payments export as such", async () => {
      expect(await disposition("?scope=all&status=disputed")).toBe(
        `attachment; filename="payments-all-${today}.csv"`,
      )
    })

    it("puts the validated status in the name", async () => {
      expect(await disposition("?status=disputed")).toBe(
        `attachment; filename="payments-disputed-${today}.csv"`,
      )
    })

    it("never puts a client-supplied merchant id or search text in the name", async () => {
      const value = await disposition(
        `?status=captured&merchantId=${encodeURIComponent('x"; evil.exe')}&search=secret`,
      )
      expect(value).toBe(`attachment; filename="payments-captured-${today}.csv"`)
    })

    it("falls back to 'filtered' when only a search is active", async () => {
      expect(await disposition("?search=refund")).toBe(
        `attachment; filename="payments-filtered-${today}.csv"`,
      )
    })
  })
})
