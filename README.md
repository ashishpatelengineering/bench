# Bench

A scratchpad for querying data. Load a CSV, write SQL against it, read the result as a table or a chart.

**Nothing you load here leaves your machine.** There is no server, no upload, no telemetry, no account. The page has no network access at all — it is enforced by a Content-Security-Policy, not just promised.

---

## Ownership and support

| | |
|---|---|
| **Owner** | _fill this in before you share it_ |
| **Channel** | _fill this in_ |
| **Support tier** | Best-effort. No on-call, no SLA. |

**Do not build a pipeline on this.** It is a tool for looking at data, not a dependency.

## What this is not for

Bench is for **exploration**, not reporting. Numbers you get here are not authoritative — they come from whatever CSV you happened to load, typed by a heuristic, on a snapshot of unknown age.

Do not paste a Bench result into a deck, a doc, or a decision. The warehouse is the source of truth. Use Bench to find the question, then go ask it properly.

## The one rule

**No server ever touches your rows.**

Treat this as a design constraint, not a limitation to be fixed later. Every property that makes Bench safe to point at production data comes from it. If a future change requires a backend that stores rows, that is a different tool and should have a different name.

Serving the folder over static HTTP is fine — a static file server never sees your data, because your data never gets sent anywhere. That does not violate the rule.

---

## Deploying to GitHub Pages

```bash
cd bench
git init
git add .
git commit -m "Bench: a scratchpad for querying data"
git branch -M main
git remote add origin https://github.com/YOUR-NAME/bench.git
git push -u origin main
```

Then on GitHub: **Settings → Pages → Source: Deploy from a branch → `main` / `(root)` → Save.**

Live at `https://YOUR-NAME.github.io/bench/` in about a minute.

Three things that will bite you:

- **Use `git add .`, not `git add *`.** The second one skips `.nojekyll`, and without it Pages runs Jekyll over the folder and can drop files.
- **Do not add a `.gitignore` that excludes `vendor/`.** Many templates do. Here `vendor/` is not build output — it is SQLite, Chart.js and PapaParse. Delete it and the app stops working. There is no command to regenerate it.
- **Commit `vendor/` as-is.** No `npm install`, no build step, nothing to compile.

## Running it locally

**Double-click `start-bench.bat`** (Windows) or **`start-bench.sh`** (Mac/Linux). It starts a
local server and opens your browser.

Do **not** double-click `index.html`. Browsers block `fetch()` from `file://`, so the SQLite
engine cannot load. Bench detects this and tells you.

Or do it yourself:

```bash
cd bench
python -m http.server 8000     # or python3
# open http://localhost:8000
```

## What is in the folder

| | |
|---|---|
| `index.html` | the page |
| `app.js` | the whole application |
| `vendor/` | SQLite (WASM), Chart.js, PapaParse — copied in, not fetched from a CDN |
| `data/` | four sample CSVs |
| `.nojekyll` | tells GitHub Pages to serve the files untouched. 0 bytes. Do not delete. |
| `start-bench.*` | local launchers. Inert on Pages. |
| `TESTS.md` | the acceptance suite |

`vendor/` is the reason Bench makes zero external requests. That is the whole security claim.

## How it works

The engine is [SQLite compiled to WebAssembly](https://sql.js.org/). Loading a CSV parses it in your browser and inserts the rows into an in-memory table.

**Each CSV becomes a table named after its file.** `orders.csv` becomes `orders`:

```sql
select * from orders limit 20;
```

Load several at once and join them. `orders.customer_id` points at `customers`, and
`orders.product_id` points at `products`:

```sql
select c.tier, count(*) as orders, round(sum(o.revenue), 2) as revenue
from orders o
join customers c on o.customer_id = c.customer_id
where o.status = 'delivered'
group by c.tier
order by revenue desc;
```

Names are sanitised: `My Orders (2025).csv` becomes `My_Orders_2025`, a file starting with a digit gets a `t_` prefix, a name colliding with a SQL keyword gets `_tbl`, and loading the same file twice gives `orders_2`. Click a table in the sidebar to insert its name at the cursor.

Quote column names containing spaces or punctuation: `select "unit price" from orders;`

### Removing tables

Hover a table in the sidebar and click the **×** to remove just that one. The others stay, and the freed name becomes available again — remove `orders`, reload `orders.csv`, and it is `orders` again rather than `orders_2`.

**Reset data** removes every table but **keeps your query**. That is the point: the tables are cheap to reload, the SQL you typed is not.

If your query references a table you removed, running it says `no such table: orders`. Load it again, or edit the query.

**Clear** empties the editor. **Reset data** empties the tables. They are deliberately separate.

Refreshing discards everything. Nothing is stored — no IndexedDB, no localStorage, no cookies. Close the tab and the data is gone.

Removing a table frees its rows inside SQLite for reuse, but the tab's memory footprint will not visibly shrink. Nothing is written to disk either way; the data is gone when the tab closes.

## How columns are typed

A column is `REAL` only if every non-empty value is an unambiguous number. Everything else is `TEXT`. Empty cells become `NULL`.

Values with leading zeros stay text, so a `staff_code` of `00042` is preserved rather than silently becoming `42`. This matters for IDs, ZIP codes, and phone numbers.

Awkward files degrade rather than break: a blank header becomes `column_3`, a repeated header gets a `_2` suffix, short rows pad with `NULL`, extra cells past the header count are dropped.

## Charts

The chart takes the **first column as labels** and the **first numeric column after it as values**. Eight rows or fewer draws a bar; more draws a line. Put the label first:

```sql
select region, sum(revenue) as revenue
from orders group by region order by revenue desc;
```

There is deliberately no chart configuration UI. If you want a different chart, write a different query. The SQL is the interface.

## Sharing a query

**Copy link** puts the query in the URL fragment (`#q=...`), base64-encoded, and copies it to your clipboard.

The link carries **the query only — never your data.** Send it in Slack; the recipient opens it, loads their own copy of the CSV, and runs the same question against it. Fragments are never sent to a server by the browser, so even the query stays local.

Opening a shared link pre-fills the editor. You still have to load the CSV it expects.

Clipboard access needs a secure context (`https://` or `http://localhost`). On a plain LAN address the copy fails, but the link is still in the address bar.

## Limits

- The table renders the first 500 rows; the row count says when more were returned.
- The chart plots the first 25 rows.
- `CREATE`, `UPDATE`, `DELETE` work on the loaded table. Changes live until you reload.
- Export CSV writes the **full** result set, not just the visible 500.
- Large files load entirely into memory and will block the tab. Multi-hundred-MB CSVs are not supported yet.

## Security posture

- **No network egress.** CSP is `default-src 'none'` with `connect-src 'self'`. The page cannot phone home.
- **Dependencies vendored and pinned** — sql.js 1.10.3, Chart.js 4.4.1, PapaParse 5.4.1. No CDN, so no third-party supply-chain surface. Licences in `vendor/`.
- **`wasm-unsafe-eval` is required** in `script-src` for SQLite to instantiate. This permits WebAssembly compilation; it does not permit `eval()` of JavaScript.
- **The WASM is fetched as bytes, not streamed.** `WebAssembly.instantiateStreaming` demands a `application/wasm` Content-Type, which Windows' `python -m http.server` does not send. Bench fetches the bytes and instantiates them directly, so it works behind any static server.
- **No persistence.** Nothing survives a refresh, so no production data is left on disk. Verified: DevTools → Application → Storage reports `0 B` with tables loaded.

### What Bench cannot protect you from

Bench makes no network requests. **Browser extensions still can.** A content script runs inside the page's origin, can read the DOM — including your loaded data — and bypasses Content-Security-Policy by design. No CSP directive prevents this.

If the data is sensitive, use an Incognito window (extensions are disabled there by default) or a clean browser profile. This is a property of browsers, not of Bench, but it is the honest limit of the "your data never leaves this machine" claim.

## Sample data

Four CSVs in `data/`. **Three of them join.**

```
customers ──< orders >── products
  (140)      (800)        (14)

weather (1,825)   standalone — good for charts
```

| File | Rows | Key |
|---|---|---|
| `customers.csv` | 140 | `customer_id` |
| `products.csv` | 14 | `product_id` |
| `orders.csv` | 800 | `customer_id`, `product_id` |
| `weather.csv` | 1,825 | — |

Load `orders.csv`, `customers.csv` and `products.csv` together, then:

```sql
-- revenue by customer tier
select c.tier, count(*) as orders, round(sum(o.revenue), 2) as revenue
from orders o
join customers c on o.customer_id = c.customer_id
where o.status = 'delivered'
group by c.tier
order by revenue desc;
```

```sql
-- three-way join: category revenue by region
select p.category, c.region, round(sum(o.revenue), 2) as revenue
from orders o
join customers c on o.customer_id = c.customer_id
join products  p on o.product_id  = p.product_id
where o.status = 'delivered'
group by p.category, c.region
order by revenue desc;
```

```sql
-- best sellers
select p.product_name, sum(o.quantity) as units, round(sum(o.revenue), 2) as revenue
from orders o
join products p on o.product_id = p.product_id
group by p.product_name
order by revenue desc;
```

```sql
-- weather: charts well as a line
select substr(date, 1, 7) as month, round(avg(temp_max_c), 1) as avg_high
from weather
where city = 'Tokyo'
group by month
order by month;
```

`customers.csv` carries an `account_code` column of zero-padded IDs. It must load as
`TEXT` and display `00028`, not `28`. That is the smoke test.

## Keyboard

`Ctrl` / `⌘` + `Enter` runs the query.

The editor grows to fit your query and shrinks when you delete, up to half the viewport, then scrolls. Drag the bottom-right corner if you want it larger still.

Click any table name in the sidebar to insert it at the cursor. Hover a table and click **×** to remove it.

## Roadmap

Everything planned has shipped: multiple tables, shareable queries, and per-table removal. **The tool is now done.**

Verified in a browser against an 11-point acceptance suite (`TESTS.md`), including the three blocking checks: it starts, no data leaves, nothing persists.

The remaining known gap is large files — CSVs load entirely into memory and will block the tab. If that becomes a real problem, stream the parse in a Web Worker. Nothing else.

Explicitly rejected: accounts, a backend, syntax highlighting (a 300KB–2MB editor for a textarea), chart config UI, AI SQL generation that sees rows, auto-saving the query into the URL (it would leak SQL into browser history), and usage telemetry — which cannot be added without breaking the property that makes this approvable.
