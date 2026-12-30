/**
 * Drooly Macaroni Order Tracker — Apps Script backend.
 *
 * Setup (one-time):
 * 1. Open the order spreadsheet → Extensions → Apps Script.
 * 2. Paste this file's contents into Code.gs.
 * 3. Deploy → New deployment → Web app → Execute as: Me → Who has access: Anyone → Deploy.
 * 4. Copy the /exec URL and set it as `API` in app.js on the dashboard.
 *
 * The sheet must keep these headers in row 1:
 * Date | Customer | Product | Price | Quantity | Total Cost | Payment Status | Mode of Payment
 */

var SCRIPT_VERSION = 1;

function doGet(){
  return out({ok:true, service:"drooly-order-tracker", v:SCRIPT_VERSION});
}

function doPost(e){
  try{
    var raw = e && e.parameter ? e.parameter.payload : null;
    if(!raw) return out({ok:false, error:"Missing payload."});
    var o = JSON.parse(raw);

    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
    var header = sheet.getRange(1,1,1,8).getValues()[0];
    function colOf(name){
      for(var i=0;i<header.length;i++)
        if(String(header[i]).trim().toLowerCase() === name.toLowerCase()) return i+1;
      return -1;
    }
    var cols = {
      date: colOf("Date"), customer: colOf("Customer"), product: colOf("Product"),
      price: colOf("Price"), qty: colOf("Quantity"), total: colOf("Total Cost"),
      paid: colOf("Payment Status"), mode: colOf("Mode of Payment")
    };
    for(var k in cols){
      if(cols[k] === -1) return out({ok:false, error:"Sheet is missing the '"+k+"' column. Keep the row-1 headers from the template."});
    }

    var date  = String(o.date  || "").trim();
    var customer = String(o.customer || "").trim();
    var product  = String(o.product  || "").trim();
    if(!customer || !product) return out({ok:false, error:"Customer and product are required."});
    var price = Number(o.price)||0, qty = Number(o.qty)||0;
    var total = price * qty;
    var paid  = (o.paid === true || o.paid === "TRUE" || o.paid === "true") ? "TRUE" : "FALSE";

    sheet.appendRow([date, customer, product, price, qty, total, paid, String(o.mode||"").trim()]);
    var lastRow = sheet.getLastRow();

    // Give Sheets a moment to apply data validation, then verify the write landed.
    SpreadsheetApp.flush();
    var check = sheet.getRange(lastRow, cols.customer).getValue();
    if(String(check).trim() !== customer){
      return out({ok:false, error:"The sheet rejected this entry (data validation). Check the allowed values in the sheet columns."});
    }

    return out({ok:true, row:lastRow, v:SCRIPT_VERSION});
  }catch(err){
    return out({ok:false, error:String(err && err.message || err)});
  }
}

function out(obj){
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
