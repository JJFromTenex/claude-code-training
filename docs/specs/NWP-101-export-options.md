# SPEC · NWP-101 — Payments export: choose columns and scope

> Written before any code. Generated with `/spec`, then edited by a human.
> Load it as context when you build: `@docs/specs/NWP-101-export-options.md`

**Ticket:** [NWP-101](../tickets/NWP-101.md)
**Author:** chiruoftpt-ai (drafted with `/spec`)
**Status:** draft

Paths below are relative to `build-battle/merchant-console/` unless they start with `docs/`.

## Problem

Ops exports the payments table several times a day, and every file contains every column, including card last-four. Anything going to a merchant is cleaned by hand first: 3–4 hours a month for Dana's team, plus a near-miss last quarter where an unedited file nearly went to the wrong merchant. Ops needs to choose the columns and the scope before downloading, with last-four off unless they turn it on.

## Current state

- `src/app/payments/page.tsx:69` — Export is a plain `<a>` to `/api/payments/export` with every URL param copied on, including `page`. There is no dialog and no client-side CSV code.
- `src/app/api/payments/export/route.ts:11-24` — `GET` runs `parseFilters` → `filterPayments` → `sortPayments` and **does not paginate**, so it already exports every matching row. It then calls `toCsv(rows)` with the default column set and `exportFilename()`.
- `src/lib/csv.ts:13-24` — `EXPORT_COLUMNS`: ten fixed columns, including `last4`. `toCsv(payments, columns)` at `:58` **already accepts a column list** and writes them in the order given. `exportFilename(date)` at `:69` stamps only the UTC date.
- `src/lib/csv.ts:52` — amount is formatted once, at serialization, by `formatMoney` (`src/lib/money.ts:15`). `currency` is already its own column.
- `src/lib/csv.test.ts` — pins escaping, column order, empty-card cells, and `exportFilename` → `payments-2026-03-14.csv`. Its header says these tests should still pass after NWP-101.
- `src/data/queries.ts:18` — `parseFilters` allowlists status, sort and direction, but **passes `merchantId` through unchecked**. That is harmless for filtering (equality only) but unsafe in a filename. `merchantById` lives in `src/data/merchants.ts`.
- `src/app/payments/page.tsx:21,36-43` — the page builds its own filters with a second status list instead of `parseFilters`, and ignores `sort`, `direction`, `from` and `to`, which the export honors. The page's `total` can therefore differ from the rows the export returns.

**Where the ticket does not match the code**

- "Building this in the browser exports the current page only": the existing export is already server-side and unpaginated. The risk is only in a rewrite.
- "Do not interpolate them into SQL": there is no SQL. The store is an in-memory array (`src/data/store.ts`). The rule that still applies is the allowlist, for `cell()` and for the filename.
- `.claude/rules/components.md` says a `Dialog` exists in `src/components/`. It does not. The closest is `Drawer` (`src/components/Drawer.tsx`, built on `@radix-ui/react-dialog`). There is no Checkbox or RadioGroup component either.

## Domain rules

| Rule | Source | What breaks if ignored |
| --- | --- | --- |
| "Money is integer minor units… Format once, at the edge, next to its currency code." | `CLAUDE.md` #1 | Amounts drift or double-format |
| "One query builder. Payment filtering goes through the builder behind `GET /api/payments`." | `CLAUDE.md` #3 | Export and table disagree on rows |
| "Anything from the client — column names… — is checked against an allowlist before it reaches a query, a filename, or the store." | `CLAUDE.md` #4, ORG-STANDARDS #7 | Unknown columns, header injection via filename |
| "Card number masked everywhere"; ticket: "Card last-four is **off** by default." | ORG-STANDARDS #8, NWP-101 | Last-four leaks to merchants again |
| "Deselecting every column disables Download rather than producing an empty file." | NWP-101 | Empty files reach merchants |
| "Every input has a label, the dialog has an accessible name, focus moves into it and returns on close, Escape closes it." | `.claude/rules/components.md` | Dialog fails accessibility review |

## Approach

Keep the export a server-side GET and extend it with two validated params: `columns` (a comma list) and `scope` (`filtered` | `all`). Column parsing and the scoped filename live in `src/lib/csv.ts` beside `EXPORT_COLUMNS`, so the allowlist and the serializer can't drift apart, and they're unit-tested in `csv.test.ts`. A missing `columns` param means the default set (all columns except `last4`), so even a bare link is safe. An unknown or empty column list returns 400. `scope=all` runs the builder with default filters. The route keeps using `filterPayments`/`sortPayments`. On the page, a new client component opens a `Drawer` with column checkboxes, scope radios, and the row count for each scope. Download is a link built from those choices and is disabled when no column is checked. The page computes both counts with `parseFilters` and `queryPayments`, so the number shown equals the rows exported.

Filename (decided with the engineer): `payments-all-<date>.csv` for all payments. For the current filter, add the validated status if set and the merchant id if it exists in `merchants`, for example `payments-disputed-mch_04-<date>.csv`. Use `payments-filtered-<date>.csv` when only search is active. Free-text search never goes into a filename. The date stays UTC.

**Considered and rejected:** building the CSV in the browser from the table's rows. The page holds 20 rows (`PAGE_SIZE`, `src/data/queries.ts:43`), the client would need a second copy of the column logic, and the allowlist would run on the client, which is UX and not enforcement. Also rejected: dropping unknown columns silently. A file with a missing column looks complete, so it's worse than an error.

## File map

| File | Add or change | Why |
| --- | --- | --- |
| `src/lib/csv.ts` | Change | Default column set without `last4`, column-list parser against `EXPORT_COLUMNS`, scope-aware `exportFilename` (date-only call still supported) |
| `src/lib/csv.test.ts` | Change | Tests for the parser, the default set, and each filename case. Existing tests stay green |
| `src/app/api/payments/export/route.ts` | Change | Read and validate `columns` and `scope`, return 400 with a JSON message on bad input, pass the columns to `toCsv` and the scope to the filename |
| `src/app/payments/page.tsx` | Change | Compute counts for both scopes via `parseFilters` + `queryPayments`, render the dialog in place of the plain link |
| `src/app/payments/export-dialog.tsx` | Add | `"use client"` dialog on `Drawer`: labelled checkboxes, scope radios, counts, Download link, disabled state |

## Plan

1. **Columns in `csv.ts`**: default set excludes `last4`; the parser accepts known names, keeps `EXPORT_COLUMNS` order, and rejects unknown or empty lists. *Done when:* new tests pass in `npm test` and the existing 9 tests still pass.
2. **Scoped filename in `csv.ts`**: all, status, status + merchant, unknown merchant ignored, search-only gives `filtered`. *Done when:* each case has a passing test.
3. **Route handler**: wire `columns` and `scope` into `export/route.ts`. *Done when:* `/api/payments/export` with no params downloads without `last4`; `?columns=id,amount` returns two columns; `?columns=pan` and `?columns=` return 400; `?scope=all&status=disputed` returns every payment.
4. **Counts on the page**: `page.tsx` derives the export count with `parseFilters`. *Done when:* the count for "current filter" equals the CSV's data rows for the same URL.
5. **Export dialog**: replaces the link. *Done when:* in the browser, last-four starts unchecked, unchecking everything disables Download, Escape closes it, and focus returns to Export.
6. **Finish**: `npm test`, `npm run lint`, `/ship-ready`, then `/pr`.

## Verification

| Acceptance criterion | How it is proven |
| --- | --- |
| Choose columns; last-four off by default | `csv.test.ts` default-set test; browser: dialog opens with last-four unchecked, CSV header has no `last4` |
| Scope current/all, current is default, row count visible | Browser on `/payments?status=disputed`: "current filter" preselected and its count equals the CSV's data rows; "all" count equals the unfiltered export's rows |
| Filename reflects scope and date | `csv.test.ts` filename cases; downloaded file is named `payments-disputed-<today>.csv` |
| Minor units internally, formatted once, currency in its own column | Unchanged path: `formatMoney` only at `src/lib/csv.ts:52`; the existing amount tests stay green; `currency` column present |
| No columns gives Download disabled, not an empty file | Browser: uncheck all and the button is disabled; server: `?columns=` returns 400 |
| Column names validated on the server | `?columns=pan` and `?columns=id,evil` return 400; parser tests |

## Risks

- **Count and file disagree** if the page keeps its own filter parsing (`page.tsx:36-43`). Mitigation: counts come from `parseFilters` on the same params the link sends.
- **Header injection through the filename.** Mitigation: the filename is built only from validated status, a merchant id found in `merchants`, and the date.
- **The `exportFilename` test pins the date-only form.** Mitigation: keep the date-only call working rather than editing the pinned test.
- **Amount sort bug in the export path**: `sortPayments` compares amounts as strings (`src/data/queries.ts:81`), so `sort=amount` exports are misordered. It isn't in this ticket's criteria, and fixing it changes shared behavior, so it's flagged here rather than fixed.

## Out of scope

- Fixing the amount sort or merging the page's filter parsing into `parseFilters`: flag them in the PR as follow-ups.
- Changing the amount cell format (the tests pin `$250.00`), persistence (NWP-203), or anything card-issuing (NWP-201).
- A shared `Dialog` component in `src/components/`: this ticket uses `Drawer` as is.

## Open questions

- There's no existing error response in the API routes to copy, so the 400 body shape (`{ error: message }`) is a guess at "the same error shape everywhere".
- Should "all payments" keep the URL's sort, or always use the default newest-first? This spec assumes the default.
