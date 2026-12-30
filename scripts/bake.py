#!/usr/bin/env python3
"""Bake data/orders.js from the Drooly Macaroni order spreadsheet (xlsx export).

Reads every tab that looks like an order sheet (has Customer + Product headers) plus the
ProductList tab (customers / products / per-customer reseller prices) and emits:
  window.ORDERS  = [{date,customer,product,price,qty,total,paid,mode,tab,priced}]
  window.CATALOG = {customers:[],products:[],modes:[],priceMap:{"cust|prod":price}}
No auth needed: the sheet is link-shared for viewing.
"""
import io, json, os, re, sys, urllib.request, zipfile, datetime
from xml.etree import ElementTree as ET

SID = "1Xbgi20zX3Llt_mkrkpyGFbxGQnfHpQMS5vkPO49L1Ow"
XLSX = f"https://docs.google.com/spreadsheets/d/{SID}/export?format=xlsx"
OUT = "data/orders.js"
M = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"

MONTHS = {m.lower(): i for i, m in enumerate(
    ["January","February","March","April","May","June","July","August","September","October","November","December"], 1)}

def to_num(v):
    s = re.sub(r"[^\d.\-]", "", str(v if v is not None else ""))
    try:
        return float(s) if s not in ("", ".", "-") else 0.0
    except ValueError:
        return 0.0

def to_bool(v):
    s = str(v if v is not None else "").strip().upper()
    return s in ("TRUE", "1", "1.0", "YES", "Y", "PAID", "\u2713")

def norm_date(v):
    """Sheets store many dates as Excel serial numbers (46327 -> 2026-11-01)."""
    if v is None:
        return ""
    raw = str(v).strip()
    if not raw:
        return ""
    try:
        n = float(raw)
        if 20000 < n < 80000:  # plausible serial range
            return (datetime.date(1899, 12, 30) + datetime.timedelta(days=int(n))).isoformat()
    except ValueError:
        pass
    return raw

def col_letter(idx):  # 1 -> A
    s = ""
    while idx:
        idx, r = divmod(idx - 1, 26)
        s = chr(65 + r) + s
    return s

def month_from_tab(name):
    """'December 2026' -> '2026-12'; 'New Years Eve Order' -> '' """
    m = re.search(r"([A-Za-z]+)\s*,?\s*(\d{4})", name)
    if m and m.group(1).lower() in MONTHS:
        return f"{m.group(2)}-{MONTHS[m.group(1).lower()]:02d}"
    return ""

def load_book():
    raw = urllib.request.urlopen(urllib.request.Request(XLSX, headers={"User-Agent": "Mozilla/5.0"}), timeout=90).read()
    z = zipfile.ZipFile(io.BytesIO(raw))
    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        for si in ET.fromstring(z.read("xl/sharedStrings.xml")):
            shared.append("".join(t.text or "" for t in si.iter(M + "t")))
    wb = ET.fromstring(z.read("xl/workbook.xml"))
    rels = {r.get("Id"): r.get("Target") for r in ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))}
    book = []
    for s in wb.find(M + "sheets"):
        target = rels[s.get(R + "id")]
        book.append((s.get("name"), "xl/" + target.lstrip("/").replace("xl/", "")))
    return z, shared, book

def read_tab(z, shared, target):
    xml = ET.fromstring(z.read(target))
    out = {}
    for row in xml.iter(M + "row"):
        rn = int(row.get("r"))
        d = {}
        for c in row:
            col = re.match(r"[A-Z]+", c.get("r")).group(0)
            v = c.find(M + "v")
            t = c.get("t")
            val = None
            if v is not None:
                val = shared[int(v.text)] if t == "s" else v.text
            elif c.find(M + "is") is not None:
                val = "".join(x.text or "" for x in c.iter(M + "t"))
            if val is not None and str(val).strip() != "":
                d[col] = str(val).strip()
        if d:
            out[rn] = d
    return out

def header_map(row):
    """{'date':2,'customer':1,...} column letters -> names, matched loosely."""
    keys = {
        "date": ("date",), "customer": ("customer", "customer name", "name"),
        "product": ("product", "product name"), "price": ("price", "reseller price", "unit price"),
        "qty": ("quantity", "qty"), "total": ("total cost", "total", "amount"),
        "paid": ("payment status", "paid", "paid?"), "mode": ("mode of payment", "mod", "payment mode"),
        "address": ("address",), "remarks": ("remarks","remark","notes","note","comments"),
    }
    m = {}
    for col, val in row.items():
        v = re.sub(r"\s+", " ", val.strip().lower())
        for field, names in keys.items():
            if v in names and field not in m:
                m[field] = col
    return m

def main():
    z, shared, book = load_book()
    catalog = {"customers": [], "products": [], "modes": [], "priceMap": {}}
    orders = []

    for name, target in book:
        rows = read_tab(z, shared, target)
        if not rows:
            continue
        first = rows[min(rows)]
        hm = header_map(first)

        # --- ProductList tab ---
        if "customer name" in [v.strip().lower() for v in first.values()] and "product name" in [v.strip().lower() for v in first.values()]:
            ccol = next(k for k, v in first.items() if v.strip().lower() == "customer name")
            pcol = next(k for k, v in first.items() if v.strip().lower() == "product name")
            prcol = next((k for k, v in first.items() if v.strip().lower() == "reseller price"), None)
            for rn in sorted(rows):
                if rn == min(rows):
                    continue
                d = rows[rn]
                cust = (d.get(ccol) or "").strip()
                prod = (d.get(pcol) or "").strip()
                if not cust or not prod:
                    continue
                if cust not in catalog["customers"]:
                    catalog["customers"].append(cust)
                if prod not in catalog["products"]:
                    catalog["products"].append(prod)
                if prcol:
                    catalog["priceMap"][f"{cust}|{prod}"] = to_num(d.get(prcol))
            continue

        # --- order tabs ---
        # Only tabs that carry the full order shape (Date + Customer + Product + Total Cost).
        # Excludes event lists like "New Years Eve Order" (no price/date columns).
        if not all(k in hm for k in ("date", "customer", "product", "total")):
            continue
        header_row = min(rows)
        tab_month = month_from_tab(name)
        for rn in sorted(rows):
            if rn <= header_row:
                continue
            d = rows[rn]
            cust = (d.get(hm["customer"]) or "").strip()
            prod = (d.get(hm["product"]) or "").strip()
            if not cust or not prod:
                continue
            qty = to_num(d.get(hm["qty"], 0)) if "qty" in hm else 0
            price = to_num(d.get(hm["price"], 0)) if "price" in hm else 0
            priced = "price" in hm and price > 0
            if not priced:
                price = catalog["priceMap"].get(f"{cust}|{prod}", 0.0)
                priced = price > 0
            total = to_num(d.get(hm["total"], 0)) if "total" in hm else 0
            if total <= 0:
                total = price * qty
            date = norm_date(d.get(hm["date"])) if "date" in hm else ""
            mode = (d.get(hm["mode"]) or "").strip() if "mode" in hm else ""
            fulfill = ""
            if mode.strip().lower() in ("delivery", "pick up", "pickup", "pick-up"):
                fulfill, mode = mode, ""
            orders.append({
                "row": rn, "date": date, "customer": cust, "product": prod,
                "price": round(price, 2), "qty": qty, "total": round(total, 2),
                "paid": to_bool(d.get(hm["paid"])) if "paid" in hm else False,
                "mode": mode, "fulfillment": fulfill,
                "remarks": (d.get(hm["remarks"]) or "").strip() if "remarks" in hm else "",
                "tab": name, "tabMonth": tab_month, "priced": priced,
                "address": (d.get(hm["address"]) or "").strip() if "address" in hm else "",
            })

    modes = {"Gcash", "Maribank", "Cash"}
    modes |= set(o["mode"] for o in orders if o["mode"])
    catalog["modes"] = sorted(modes)

    os.makedirs("data", exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("// AUTO-BAKED from the Google Sheet by scripts/bake.py — do not edit by hand.\n")
        f.write("window.BAKED_AT = " + json.dumps(datetime.datetime.now().strftime("%b %d, %Y %I:%M %p")) + ";\n")
        f.write("window.ORDERS = " + json.dumps(orders, ensure_ascii=False, separators=(",", ":")) + ";\n")
        f.write("window.CATALOG = " + json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + ";\n")
    print(f"baked {len(orders)} orders from {len(set(o['tab'] for o in orders))} tab(s); "
          f"{len(catalog['customers'])} customers, {len(catalog['products'])} products, "
          f"{len(catalog['priceMap'])} price rows")

if __name__ == "__main__":
    sys.exit(main())
