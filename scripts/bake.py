#!/usr/bin/env python3
"""Bake data/orders.js from the Drooly Macaroni orders Google Sheet (link-shared CSV)."""
import csv, io, json, os, re, sys, urllib.request

SHEET_ID = "1Xbgi20zX3Llt_mkrkpyGFbxGQnfHpQMS5vkPO49L1Ow"
CSV_URL = f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/gviz/tq?tqx=out:csv&gid=0"
OUT = "data/orders.js"

def num(s):
    s = re.sub(r"[^\d.\-]", "", str(s or ""))
    try:
        return float(s) if s not in ("", ".") else 0.0
    except ValueError:
        return 0.0

def main():
    req = urllib.request.Request(CSV_URL, headers={"User-Agent": "Mozilla/5.0"})
    text = urllib.request.urlopen(req, timeout=60).read().decode("utf-8")
    rows = list(csv.reader(io.StringIO(text)))
    head = [h.strip().lower() for h in rows[0]]
    idx = {h: i for i, h in enumerate(head)}
    orders = []
    for r in rows[1:]:
        if len(r) < len(head) or not (r[idx["customer"]]).strip():
            continue
        paid = (r[idx["payment status"]] if "payment status" in idx else "").strip().upper()
        orders.append({
            "date": (r[idx["date"]] if "date" in idx else "").strip(),
            "customer": r[idx["customer"]].strip(),
            "product": (r[idx["product"]] if "product" in idx else "").strip(),
            "price": num(r[idx["price"]] if "price" in idx else 0),
            "qty": int(num(r[idx["quantity"]] if "quantity" in idx else 0)),
            "total": num(r[idx["total cost"]] if "total cost" in idx else 0),
            "paid": paid in ("TRUE", "PAID", "\u2713"),
            "mode": (r[idx["mode of payment"]] if "mode of payment" in idx else "").strip(),
        })
    os.makedirs("data", exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("// AUTO-BAKED from the Google Sheet by scripts/bake.py — do not edit by hand.\n")
        f.write("window.BAKED_AT = ")
        json.dump(__import__("datetime").datetime.now().strftime("%b %d, %Y %I:%M %p"), f)
        f.write(";\nwindow.ORDERS = ")
        json.dump(orders, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")
    print(f"baked {len(orders)} orders -> {OUT}")

if __name__ == "__main__":
    sys.exit(main())
