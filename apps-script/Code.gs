/**
 * Drooly Macaroni Order Tracker — Apps Script backend (v2).
 * Finds the real header row by itself (any tab, any title rows above it).
 *
 * Setup:
 * 1. Open the order spreadsheet -> Extensions -> Apps Script.
 * 2. Paste this file's contents into Code.gs (replace everything).
 * 3. Deploy -> Manage deployments -> pencil -> Version: New version -> Deploy (SAME /exec URL).
 *    (First time only: Deploy -> New deployment -> Web app -> Execute as: Me -> Who has access: Anyone.)
 *
 * Expected headers somewhere in the first ~12 rows of a tab:
 * Date | Customer | Product | Price | Quantity | Total Cost | Payment Status | Mode of Payment
 */

var SCRIPT_VERSION = 2;

function doGet(e){
  // Open the /exec URL in a browser to see exactly what this script can see.
  var info = locate();
  return out({
    ok: true,
    service: "drooly-order-tracker",
    v: SCRIPT_VERSION,
    sheet: info.sheet ? info.sheet.getName() : null,
    headerRow: info.headerRow || null,
    headers: info.header || null,
    tabs: SpreadsheetApp.getActiveSpreadsheet().getSheets().map(function(s){ return s.getName(); })
  });
}

function doPost(e){
  try{
    var raw = e && e.parameter ? e.parameter.payload : null;
    if(!raw) return out({ok:false, error:"Missing payload.", v:SCRIPT_VERSION});
    var o = JSON.parse(raw);

    var info = locate();
    if(!info.sheet){
      var tabs = SpreadsheetApp.getActiveSpreadsheet().getSheets().map(function(s){ return s.getName(); });
      return out({ok:false, error:"Could not find a header row with Customer + Product. Tabs: " + tabs.join(", "), v:SCRIPT_VERSION});
    }

    var sheet = info.sheet, header = info.header, headerRow = info.headerRow;
    function colOf(name){
      for(var i=0;i<header.length;i++){
        var h = String(header[i]).trim().toLowerCase().replace(/[^a-z ]/g,"");
        if(h === name.toLowerCase()) return i+1;
      }
      return -1;
    }
    var cols = {
      date: colOf("Date"), customer: colOf("Customer"), product: colOf("Product"),
      price: colOf("Price"), qty: colOf("Quantity"), total: colOf("Total Cost"),
      paid: colOf("Payment Status"), mode: colOf("Mode of Payment")
    };
    for(var k in cols){
      if(cols[k] === -1){
        return out({ok:false, error:"Header row found (row " + headerRow + ") but no '" + k + "' column. Headers seen: " + header.join(" | "), v:SCRIPT_VERSION});
      }
    }

    var date     = String(o.date || "").trim();
    var customer = String(o.customer || "").trim();
    var product  = String(o.product || "").trim();
    if(!customer || !product) return out({ok:false, error:"Customer and product are required.", v:SCRIPT_VERSION});
    var price = Number(o.price)||0, qty = Number(o.qty)||0;
    var total = price * qty;
    var paid  = (o.paid === true || o.paid === "TRUE" || o.paid === "true") ? "TRUE" : "FALSE";

    var lastRow = Math.max(sheet.getLastRow() || 0, headerRow);
    var target = lastRow + 1;
    var width = Math.max(header.length, 8);
    var row = [];
    for(var c=0;c<width;c++) row.push("");
    row[cols.date-1]     = date;
    row[cols.customer-1] = customer;
    row[cols.product-1]  = product;
    row[cols.price-1]    = price;
    row[cols.qty-1]      = qty;
    row[cols.total-1]    = total;
    row[cols.paid-1]     = paid;
    row[cols.mode-1]     = String(o.mode||"").trim();
    sheet.getRange(target, 1, 1, width).setValues([row]);
    SpreadsheetApp.flush();

    var check = sheet.getRange(target, cols.customer).getValue();
    if(String(check).trim() !== customer){
      return out({ok:false, error:"The sheet rejected this entry (data validation). Check the allowed values in that column.", v:SCRIPT_VERSION});
    }

    return out({ok:true, row:target, sheet:sheet.getName(), v:SCRIPT_VERSION});
  }catch(err){
    return out({ok:false, error:String(err && err.message || err), v:SCRIPT_VERSION});
  }
}

/** Find the tab + header row that holds the order columns. */
function locate(){
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheets = ss.getSheets();
  for(var s=0;s<sheets.length;s++){
    var sh = sheets[s];
    var maxRow = Math.min(sh.getLastRow() || 0, 12);
    if(maxRow < 1) continue;
    var maxCol = Math.max(sh.getLastColumn() || 0, 8);
    var block = sh.getRange(1, 1, maxRow, maxCol).getValues();
    for(var r=0;r<block.length;r++){
      var cells = block[r].map(function(c){ return String(c).trim().toLowerCase(); });
      if(cells.indexOf("customer") >= 0 && cells.indexOf("product") >= 0){
        return {sheet: sh, header: block[r], headerRow: r+1};
      }
    }
  }
  return {sheet:null, header:null, headerRow:null};
}

function out(obj){
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
