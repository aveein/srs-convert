# Coda (Superhuman Docs) capabilities

Researched by Agent B on 2026-11-27. **Read "Live test results" first.** Sections after it were written from documentation before testing; where they differ, the live results are correct.

**Status of the REST/MCP comparison required by `prompt.md` 3.4: PARTLY VERIFIED** (see below).

## Live test results (2026-11-27, one real document, one token)

The token works for both REST and MCP. The first round used reads only. REST export was then tested on two pages, with the user's approval.

### Blocker: MCP quota
On this account MCP stopped with a tool error: weekly limit of **30 MCP requests**. The message offers unlimited access through the Doc Maker upgrade (not tested). Which requests count is unknown. Reading each page needs at least one `content_read` call, so a 200-page document cannot be extracted through MCP within this limit.

### Verified
| Subject | Result |
|---|---|
| Document | 200 pages, all `canvas`; 57 effectively hidden; 14 top-level; 16 tables |
| Page order | REST list order equals a pre-order walk of its `parent`/`children` tree. Titles are in the same order in MCP |
| Page IDs | REST `canvas-X` equals the last part of MCP `canvasUri`, for all 200. MCP `pageUri` (`pages/section-Y`) can use a different suffix and is relative: prefix `coda://docs/{docId}/` |
| MCP outline | The top-level `pages` list holds all 200 pages; `childPageOutlines` repeats children, so do not count both. Paginates with `pagination.hasMore` |
| MCP results | JSON in a text part, wrapped as `{ toolName, result }`. No `structuredContent` |
| `content_read` | `content` is `<block id="cl-...">markdown</block>` items. Also `totalBlocks`, `hasMore`, `tables`, `formulas`, `controls`. Block IDs equal REST line IDs |
| Empty lines | MCP leaves them out but counts them in `totalBlocks`. All 23 REST lines missing from MCP were empty |
| REST line content | Read all 200 pages (2,955 lines) without errors. Styles seen: `paragraph`, `numberedList`, `h2`, `h3` |
| REST tables | All 16 tables read; 222 rows, equal to the sum of `rowCount`. Column types: 52 text, 2 number, 2 select, 1 date, 1 canvas (empty in all 10 rows). No image or attachment columns seen |

### REST line content compared with MCP (21 pages)
| Feature | In MCP | Kept by REST line content |
|---|---|---|
| Images | 18 lines | 0: each is an empty line |
| Links with a URL | 57 lines | 0 URLs kept |
| Bold | 34 lines | 0 markers kept |

REST line content is therefore **unsuitable** as the body source. The MCP sample also had ordered lists with indentation, headings, strikethrough, and images hosted on `codahosted.io` (mostly named `.png`).

`content_read` `tables` entries give `tableUri`, page, columns, views and row count. Whether they show a table's position within the text is not verified.

### REST HTML export (2 pages)
**Result: use REST HTML export as the page body source.** This is based on a sample of two pages.

- `POST .../export` returned 202 and completed in about 2 s per page. It worked with this token. The token's restrictions are unknown, so whether a read-only token can export is **still not verified**.
- `downloadLink` is a signed HTTPS link on an Amazon S3 host. It downloaded without the Coda token. Never send the token to it, and never log it.

| Compared | Result |
|---|---|
| Text | All 40 non-empty REST text lines on page 1 found (with or without link text; REST lines leave link text out) |
| Links (page 1) | 18 in both MCP and export. 17 have the same path. For the other, the export URL resolves to the page named in the link text; the MCP URL returns not found |
| Link text and hosts | Export has page titles as link text; the MCP sample used URLs as text. Hosts differ (`coda.io`, `docs.superhuman.com`) |
| Images (page 1) | 1 in both |
| Bold and underline | 2 bold runs in both. Export also marks underline, which the MCP text did not show |
| Lists | Real nested `ol`/`ul` with `list-style-type` (`decimal`, `lower-alpha`, `lower-roman`). Nesting uses `li` wrappers with `list-style-type: none` that must not render as items |
| Tables (page 2) | Both tables appear inline at their position, with the expected rows and columns (plus a header row) |

HTML details for the parser:
- Formatting is in inline `style` attributes on `span`, not in `b` or `strong`.
- `table[data-coda-grid-id]`, `th[data-coda-column-id]` and `data-coda-column-format` identify tables and columns. A `caption` holds a visible table title. One table's header cells had `font-size: 0px` and no caption; treat that header as hidden in the source.
- Block IDs were **not** present in the HTML.
- `img` has `data-coda-blob-id`, `data-coda-blob-hash`, `data-coda-mime-type`, `data-coda-size`, `width` and `height`.
- The tested image on `codahosted.io` downloaded **without authentication**; its bytes matched the declared size and type. Treat image URLs as sensitive. Expiry is unknown (no expiry headers).

### Still NOT VERIFIED
MCP content for the other 179 pages; colors, highlights, checklists, code, quotes, callouts, dividers, embeds and attachments; whether image URLs expire; export for the other 198 pages, its rate limits, read-only token permission, and Markdown export.

## Sources and confidence

| Source | How it was read | Confidence |
|---|---|---|
| [REST OpenAPI spec 1.7.0](https://coda.io/apis/v1/openapi.json) | Downloaded and parsed | Official schema |
| [MCP tools reference](https://docs.superhuman.com/@bharat-batra/tools-and-endpoints) | Through a page-extraction tool | Official page. Wording may not be exact. No example responses |
| [Getting started with the MCP](https://coda.io/resources/guides/getting_started_with_coda_mcp) | Through a page-extraction tool | No endpoint, auth or limit details |
| [MCP connection help article](https://help.superhuman.com/hc/en-us/articles/46210076980365-Connect-to-the-Superhuman-Docs-MCP) | Returned 403. Search-result summaries only | Unconfirmed |

Coda is now named Superhuman Docs.

## REST API

Base URL: `https://docs.superhuman.com/apis/v1`

### Authentication
- The spec documents Bearer tokens only. It documents no anonymous access, so do not assume a URL-only import can read a public document through REST.
- Tokens can be restricted by operation: read access allows `GET`; write access allows `POST`, `PUT` and `DELETE`. They can also be restricted to documents or tables.
- `/whoami` and `/resolveBrowserLink` work with any token.

### Discovery
- `GET /docs/{docId}`, `/pages`, `/tables`, `/tables/{id}/columns`, `/tables/{id}/rows`, `/formulas`, `/controls`.
- A page has `parent`, `children`, `contentType` (`canvas`, `embed`, `syncPage`), `isHidden` and `isEffectivelyHidden`. The spec description we read does not state that `/pages` returns pages in display order. Verify it.
- `tableType` is `table`, `view` or `database`.
- Lists use `nextPageToken`. Maximum page sizes can change, so follow the token until it is absent.

### Page content: two routes

**1. `GET .../pages/{id}/content` (not sufficient alone)**
- The only item type is `line`, and the only content format is `plainText`.
- Line styles: `blockQuote`, `bulletedList`, `checkboxList`, `code`, `collapsibleList`, `h1`–`h4`, `numberedList`, `paragraph`, `pullQuote`. `lineLevel` gives indentation.
- The schema has no inline formatting, links, tables, images, dividers or checkbox state. Using only this route would lose content.

**2. Page export**
- `POST .../pages/{id}/export` with `outputFormat` `html` or `markdown`, then poll `GET .../export/{requestId}`, then fetch `downloadLink`. The link expires; poll again for a new one.
- The spec does not describe what the exported file contains. **NOT VERIFIED.**
- **Risk (inferred from the token rules above):** export starts with `POST`, so a read-only token will probably be refused. Using export may require write access. Test this. If confirmed, the app must tell the user, and the REST client must allow no other `POST`, `PUT` or `DELETE`.

### Tables
- Use `valueFormat=rich`: text is returned as Markdown; currency, lookup, image, person and hyperlink values as JSON-LD.
- `sortBy=natural` gives on-screen order but forces `visibleOnly=true`, which leaves out hidden and filtered rows. To avoid silent omission, fetch all rows without `natural`, and use a second `natural` pass only for the order of visible rows.
- `Table.rowCount` can be used to check completeness. For views and filtered tables, verify what it counts.

### Images and attachments
- The spec has no asset or attachment download endpoint.
- URLs appear in rich cell values (for example `ImageObject.url`) and may appear in page exports. Whether they need authentication, when they expire, and how attachments are represented are **NOT VERIFIED**.

### Limits and consistency
- The downloaded spec shows unfilled placeholders for the numeric rate limits. Handle `429` with backoff.
- Responses come from a snapshot that may be slightly stale. `X-Coda-Doc-Version: latest` returns an error (400) instead of stale data.

### URLs
- The spec's example browser link is `https://docs.superhuman.com/d/_dAbCDeFGH` for document ID `AbCDeFGH`. The parser must accept both `coda.io` and `docs.superhuman.com`.
- `GET /resolveBrowserLink` is the authoritative way to confirm what a link refers to.

## MCP server

- Endpoint: `https://docs.superhuman.com/apis/mcp` (**unconfirmed**; search summaries only).
- Authentication: OAuth or a Bearer personal token with MCP scope (**unconfirmed**; search summaries and a user report).
- Rate limits and plan requirements: not found.
- Beta: the reference says tool names and parameters can change. It advises `listTools` and `callTools`, and says the names should not be used directly in code. This app depends on specific read tools, so it must check their schemas at runtime and fail clearly.

### Read tools

| Tool | Parameters | Notes |
|---|---|---|
| `whoami` | none | Account and workspaces |
| `url_convert` | `action`, `url` or `uri`, `scope` | Browser URL to resource URI |
| `document_outline` | `uri`, `pageLimit` (max 50, default 25), `pageOffset`, `includePermissions` | Leave `includePermissions` false |
| `page_describe` | `uri` | Metadata only, including `canvasUri` |
| `content_read` | `uri`, `contentTypesToInclude` (required: `markdown`, `tables`, `formulas`, `controls`, `comments`), `markdownBlockLimit` (default 100), `markdownBlockOffset`, `markdownBlockContentLimit`, `markdownSearchTerms` | Blocks with IDs |
| `table_columns_read` | `uri`, `include` (`formats`, `views`) | Includes `rowCount` |
| `table_rows_read` | `uri`, `rowLimit` (max 100, default 50), `rowOffset`, `columnsToInclude`, `filterFormula`, `rowNumbersOrIds`, `includeComments` | Cell format not documented |

- `content_read` has a per-block character limit (`markdownBlockContentLimit`). Its default is not stated. Check every block for truncation.
- `table_rows_read` returns a `canvasUri` for canvas-typed cells. Their content needs a separate `content_read`.
- How `content_read` returns colors, highlights, checklist state, images, embeds, callouts and attachments is not documented. **NOT VERIFIED.**

## Provider choice (provisional)

`AUTO` rule, based on the live results above:
- Page tree, tables and rows: REST.
- Page body: REST HTML export. If export is refused, fail with a clear message. Never fall back to REST line content.
- MCP: optional. Do not depend on it, because of the weekly quota.
- Record anything the parser cannot map as `UNSUPPORTED` or as a fidelity warning.

## Verification still needed

Needs a real document and a token, entered locally and never pasted into chat or committed.

For both routes, check: headings, nested lists, checklist state, colors and highlights, links, tables (including hidden rows and views), code, quotes, callouts, collapsible sections, dividers, images, captions, attachments, embeds, page order, large-page pagination and rate limits. Also check whether a read-only token can start a REST export.

## Implications for Agent A's draft contracts and schema

Reviewed read-only at about 16:07 on 2026-11-27, while Step 0 was in progress. These are cheapest to change before the contracts are frozen.

1. **Idempotent follow-up jobs.** `JobContext.enqueue` takes no idempotency key, although `QueueJob.idempotencyKey` is required and unique. A retried discovery job must not create duplicate page jobs. Add `options?: { idempotencyKey: string; delayMs?: number }`.
2. **Retry control.** A handler cannot say whether a failure is permanent (401, unsupported) or retryable after a delay (429). Add error types or fields in `jobs.ts`.
3. **Completion fan-in.** Nothing defines who starts the next stage after all page, table and asset jobs finish. B can check the database and enqueue with one fixed idempotency key, which depends on item 1. The check must also run when the last job fails permanently, so say how a handler learns it is on the final attempt.
4. **Credentials in jobs.** Extraction payloads carry no connection or user. B can look them up through `extractionJobId`, `Document.userId` and `Document.connectionId`. An `inline` token cannot reach a background job unless A saves it encrypted; define that behaviour.
5. **Two connections per document.** `Document.connectionId` holds one connection, and a connection has one type. If `AUTO` ever uses REST and MCP together, a document needs one of each.
6. **Assets in table cells.** `DocumentImage`, `DocumentAttachment` and `NormalizedAsset` link to a page and block only. Add nullable table row and column references.
7. **Asset retries.** Neither asset model has a unique source key, so a retry can create duplicates. Add one, for example unique `(documentId, sourceKey)`.
8. **Block types.** Add `CALLOUT` to the TypeScript union and `DocumentBlockType`. Add a way to mark pull quotes and collapsible lists (REST styles `pullQuote`, `collapsibleList`).
9. **Fidelity warnings.** Add a place, per page or block, for "content was read but some formatting or data could not be represented". `UNSUPPORTED` covers only whole blocks.
10. **Anonymous access.** `anonymous` credentials may have no working route (see REST authentication). `CodaGateway.checkAccess` should be able to answer "authentication required" without trying it.
