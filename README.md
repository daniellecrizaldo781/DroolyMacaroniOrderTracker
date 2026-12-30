# Drooly Macaroni — Order Tracker

Dashboard for tracking Drooly Macaroni customer orders, with daily / weekly / monthly
overviews and per-customer Statement of Account (paid / unpaid).

- **Data source:** [Google Sheet](https://docs.google.com/spreadsheets/d/1Xbgi20zX3Llt_mkrkpyGFbxGQnfHpQMS5vkPO49L1Ow/edit?gid=0) — the tracker reads it directly (link-share on).
- **Add Order** writes a new row into the same sheet via an Apps Script web app
  (`apps-script/Code.gs`) bound to that spreadsheet.
- Theme: [droolymacaroni.com](https://droolymacaroni.com/) colors & logo.

## Setting up the Apps Script save endpoint (one-time)

1. Open the Google Sheet → **Extensions → Apps Script**.
2. Paste the contents of [`apps-script/Code.gs`](apps-script/Code.gs).
3. Deploy → **New deployment** → type **Web app**
   - Execute as: **Me**, Who has access: **Anyone**
4. Copy the `/exec` URL and set it as `API` in `app.js` (top of file).

## Adding an order

Use the **+ Add Order** tab on the dashboard. The order is appended to the sheet
automatically, and appears on the dashboard within seconds.
