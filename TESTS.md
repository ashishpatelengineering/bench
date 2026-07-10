# Bench — Acceptance Tests

Work top to bottom. **Tests 1, 2 and 9 are blocking.** If any fails, do not deploy.

## Setup

```bash
cd bench
python -m http.server 8000      # or python3, whichever you have
```

Open `http://localhost:8000`.

> Double-clicking `index.html` will **not** work. The SQLite engine loads its
> WebAssembly with `fetch()`, which browsers block on `file://`. Expected.

---

## 1. Engine starts — BLOCKING

**Do:** Load the page. Look at the top-right of the QUERY panel.

**Expect:** `READY`.

**If `PREPARING…` forever:** open DevTools (F12) → Console.
- *"Executing inline script violates… script-src"* → the app code is inline and CSP blocked it. All JS must live in `app.js`.
- *"Refused to compile or instantiate WebAssembly"* → `script-src` is missing `'wasm-unsafe-eval'`.
- *404 on `app.js` or `vendor/*`* → a file did not survive the unzip.

**Note:** one benign warning is expected — *"The Content Security Policy directive
'frame-ancestors' is ignored when delivered via a `<meta>` element."* It should no
longer appear, but if it does, it is harmless.

---

## 2. No network egress — BLOCKING

**Do:** DevTools → Network. Tick *Disable cache*. Reload. Load a CSV, run a query.

**Expect:** Requests only to `localhost:8000` — `index.html`, `app.js`, four files
from `vendor/`, and the CSV you picked. **Nothing to any other domain.**

**Then:** disconnect the network entirely and reload. It must still work.

**If anything reaches out:** the core security claim is false. Stop.

---

## 3. Leading zeros survive

**Do:** Load `data/customers.csv`. Run:

```sql
select employee_id, account_code, name from customers limit 5;
```

**Expect:** sidebar types `account_code` as `TEXT`. Column shows `00028` —
**not** `28`. `account_code` left-aligned, `salary` right-aligned.

**Do not open the CSVs in Excel and re-save.** Excel strips leading zeros on disk.

---

## 4. Multiple tables

**Do:** Click **Load CSVs**, select `orders.csv` **and** `customers.csv` together.

**Expect:** two entries in the sidebar — `orders` (800 rows), `customers` (240 rows).

```sql
select category, round(sum(revenue), 2) as total
from orders where status = 'delivered'
group by category order by total desc;
```

**Expect:** 5 rows, Electronics highest.

**Then a real join:**

```sql
select c.tier, count(*) as orders, round(sum(o.revenue), 2) as revenue
from orders o join customers c on o.customer_id = c.customer_id
where o.status = 'delivered' group by c.tier order by revenue desc;
```

**Expect:** 3 rows — standard, gold, platinum.

---

## 5. Table names are sanitised

**Do:** copy `orders.csv` to awkward names and load them.

```
copy data\orders.csv "data\My Orders (2025).csv"
copy data\orders.csv data\2024-sales.csv
```

**Expect:** sidebar shows `My_Orders_2025` and `t_2024_sales`.
Load `orders.csv` twice → the second becomes `orders_2`.

---

## 6. Share link carries the query, not the data

**Do:** load a CSV, write a query, click **Copy link**. Paste into a new tab.

**Expect:** URL like `http://localhost:8000/#q=c2VsZWN0...`. The new tab pre-fills the
editor. Status says the CSV still needs loading. **Decode the base64 — it contains
only SQL, no data.**

Clipboard needs `localhost` or `https://`. On a LAN IP the copy fails but the link
still appears in the address bar. Intentional.

---

## 7. Charts

**Do:** load `weather.csv`:

```sql
select substr(date, 1, 7) as month, round(avg(temp_max_c), 1) as avg_high
from weather where city = 'Tokyo' group by month order by month;
```

Switch to **View as chart**.

**Expect:** a line chart with 12 points (>8 rows → line). Switch to table and back —
it must redraw, not appear squashed or blank.

**Then:** run `select 1;` and switch to chart → "Nothing to chart".

---

## 8. Bad input degrades, doesn't break

Create a malformed file:

```
echo name,,name,value> nasty.csv
echo a,x,b,1>> nasty.csv
echo c,y,d>> nasty.csv
echo e,z,f,3,EXTRA>> nasty.csv
```

**Expect:** columns `name`, `column_2`, `name_2`, `value`. Row 2 shows `·` (NULL) in
the last column. `EXTRA` is dropped. No crash.

**Then:** load an empty file. **Expect:** a readable error, and **previously loaded
tables are still there.**

---

## 9. Nothing persists — BLOCKING

**Do:** load a CSV. Refresh. DevTools → Application → Storage.

**Expect:** back to "No data yet". **Local Storage, Session Storage, IndexedDB and
Cookies all empty.**

**If anything is stored:** production data is left on disk after the tab closes. Stop.

---

## 10. Exports

**Do:** `select * from weather;`

**Expect:** `1,825 rows (showing first 500)`. Click **Export CSV** → the file has
**1,826 lines** (header + 1,825), not 501.

Switch to chart view → **Export chart** downloads a PNG.

---

## 11. Interactions

- Click a table name in the sidebar → inserts it at the cursor
- `Ctrl`/`⌘` + `Enter` runs the query
- **Clear** empties editor *and* results, chart, row count
- `select nope from orders;` → red error, previous results stay, no crash
- Load the same file twice in a row → works

---

---

## 12. Removing tables

**Do:** load `orders.csv`, `customers.csv` and `weather.csv` together. Write any query.

1. Hover `customers` in the sidebar → a **×** appears on the right. Click it.
   **Expect:** `customers` is gone. `orders` and `weather` remain. Status says
   *"Removed customers."* Your query text is untouched.

2. Run `select * from customers limit 1;`
   **Expect:** `SQL error: no such table: customers`. No crash.

3. Load `customers.csv` again.
   **Expect:** it comes back as **`customers`**, not `customers_2` — the name was freed.

4. Click **Reset data**.
   **Expect:** all tables gone, sidebar reads "No data yet", **the editor still contains
   your query**, and the status says so. Run/Clear/Copy link disable.

5. Click the **×** on the last remaining table (rather than Reset).
   **Expect:** same empty state, query preserved.

**Also:** clicking **×** must *not* insert the table name into the editor. The name area
and the button are separate hit targets.

---

## 13. Editor grows and shrinks

**Do:** load a CSV. Paste a five-line query, e.g. the `orders` aggregation from test 4.

**Expect:** all five lines visible with **no scrollbar** in the editor.

1. Keep adding lines. **Expect:** the box grows to fit. Past roughly half the screen
   height it stops growing and scrolls instead.
2. Delete lines back down. **Expect:** the box **shrinks** again. It must not stay tall.
3. Click **Clear**. **Expect:** back to its starting height, ~5 lines.
4. Click a table name in the sidebar to insert it. **Expect:** height stays correct.
5. Open a `#q=` share link with a long query. **Expect:** editor opens already sized to
   fit it, not cramped at 5 lines.

Step 2 is the real test — an editor that only grows is the usual bug.
The drag-handle in the bottom-right still works if you want it bigger than the cap.

---

## Sign-off

| # | Test | Pass |
|---|------|------|
| 1 | Engine READY | ☐ |
| 2 | No network egress | ☐ |
| 3 | Leading zeros | ☐ |
| 4 | Multiple tables | ☐ |
| 5 | Names sanitised | ☐ |
| 6 | Share link | ☐ |
| 7 | Charts | ☐ |
| 8 | Bad input | ☐ |
| 9 | Nothing persists | ☐ |
| 10 | Exports | ☐ |
| 11 | Interactions | ☐ |
| 12 | Removing tables | ☐ |
| 13 | Editor grows/shrinks | ☐ |

**1, 2, 9 must pass:** it runs; data cannot leave; data is not left behind.
