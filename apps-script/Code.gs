/**
 * Drooly Macaroni Order Tracker — Apps Script backend (v3).
 * - finds the order tab + header row automatically
 * - repairs the broken dropdown validation on the row it appends to
 *   (the sheet's B75:B1001 list points at ProductList!A75:A1001, which is empty)
 * - falls back to the ProductList reseller price when no price is given
 *
 * Deploy: Deploy -> Manage deployments -> pencil -> Version: New version -> Deploy (SAME /exec URL)
 */

var SCRIPT_VERSION = 3;

function doGet(e){
  var info = locate();
  return out({
    ok: true, service: "drooly-order-tracker", v: SCRIPT_VERSION,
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
    if(!info.sheet) return out({ok:false, error:"No order tab found (needs Customer + Product headers).", v:SCRIPT_VERSION});

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = info.sheet, header = info.header, headerRow = info.headerRow;

    function colOf(name){
      for(var i=0;i<header.length;i++){
        var h = String(header[i]).trim().toLowerCase().replace(/[^a-z ]/g,"");
        if(h === name.toLowerCase()) return i+1;
      }
      return -1;
    }
    var C = {
      date: colOf("Date"), customer: colOf("Customer"), product: colOf("Product"),
      price: colOf("Price"), qty: colOf("Quantity"), total: colOf("Total Cost"),
      paid: colOf("Payment Status"), mode: colOf("Mode of Payment")
    };
    for(var k in C){
      if(C[k] === -1) return out({ok:false, error:"Header row (row "+headerRow+") has no '"+k+"' column. Headers: "+header.join(" | "), v:SCRIPT_VERSION});
    }

    var customer = String(o.customer||"").trim();
    var product  = String(o.product||"").trim();
    var date     = String(o.date||"").trim();
    if(!customer || !product) return out({ok:false, error:"Customer and product are required.", v:SCRIPT_VERSION});

    var price = Number(o.price)||0;
    var qty   = Number(o.qty)||0;
    if(price <= 0) price = resellerPrice(ss, customer, product);
    var total = price * qty;
    var paid  = (o.paid === true || o.paid === "TRUE" || o.paid === "true") ? "TRUE" : "FALSE";

    // first empty row from the header down
    var last = sheet.getLastRow();
    var target = Math.max(last, headerRow) + 1;
    for(var r = headerRow + 1; r <= last; r++){
      if(String(sheet.getRange(r, C.customer).getValue()).trim() === ""){ target = r; break; }
    }

    // repair dropdown validation on this row so the sheet does not reject the values
    repairValidation(ss, sheet, target, C);

    var width = Math.max(header.length, 8);
    var row = [];
    for(var c=0;c<width;c++) row.push("");
    row[C.date-1]     = date;
    row[C.customer-1] = customer;
    row[C.product-1]  = product;
    row[C.price-1]    = price;
    row[C.qty-1]      = qty;
    row[C.total-1]    = total;
    row[C.paid-1]     = paid;
    row[C.mode-1]     = String(o.mode||"").trim();
    sheet.getRange(target, 1, 1, width).setValues([row]);
    SpreadsheetApp.flush();

    var check = String(sheet.getRange(target, C.customer).getValue()).trim();
    if(check !== customer){
      return out({ok:false, error:"The sheet rejected this entry (data validation).", v:SCRIPT_VERSION});
    }
    return out({ok:true, row:target, sheet:sheet.getName(), price:price, total:total, v:SCRIPT_VERSION});
  }catch(err){
    return out({ok:false, error:String(err && err.message || err), v:SCRIPT_VERSION});
  }
}

/** Reseller price for customer+product from the ProductList tab. */
function resellerPrice(ss, customer, product){
  var list = null;
  var sheets = ss.getSheets();
  for(var i=0;i<sheets.length;i++){
    if(sheets[i].getName().toLowerCase() === "productlist"){ list = sheets[i]; break; }
  }
  if(!list) return 0;
  var rows = list.getDataRange().getValues();
  var head = rows[0];
  var a=-1,b=-1,c=-1;
  for(var j=0;j<head.length;j++){
    var h = String(head[j]).trim().toLowerCase();
    if(h === "customer name") a = j;
    if(h === "product name" && b === -1) b = j;
    if(h === "reseller price") c = j;
  }
  if(a<0 || b<0 || c<0) return 0;
  for(var r=1;r<rows.length;r++){
    if(String(rows[r][a]).trim() === customer && String(rows[r][b]).trim() === product) return Number(rows[r][c])||0;
  }
  return 0;
}

/** Make sure the target row's Customer/Product cells accept what we write. */
function repairValidation(ss, sheet, row, C){
  var list = null;
  var sheets = ss.getSheets();
  for(var i=0;i<sheets.length;i++){
    if(sheets[i].getName().toLowerCase() === "productlist"){ list = sheets[i]; break; }
  }
  if(!list) return;

  var custRule = SpreadsheetApp.newDataValidation()
    .requireValueInRange(list.getRange("A2:A1000"), true)
    .setAllowInvalid(false).setHelpText("Pick a customer from ProductList.").build();
  var prodRule = SpreadsheetApp.newDataValidation()
    .requireValueInRange(list.getRange("B2:B1000"), true)
    .setAllowInvalid(false).setHelpText("Pick a product from ProductList.").build();

  sheet.getRange(row, C.customer).setDataValidation(custRule);
  sheet.getRange(row, C.product).setDataValidation(prodRule);
}

/** Find the tab + header row holding the order columns. */
function locate(){
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheets = ss.getSheets();
  for(var s=0;s<sheets.length;s++){
    var sh = sheets[s];
    var maxRow = Math.min(sh.getLastRow() || 0, 12);
    if(maxRow < 1) continue;
    var maxCol = Math.max(sh.getLastColumn() || 0, 8);
    var block = sh.getRange(1,1,maxRow,maxCol).getValues();
    for(var r=0;r<block.length;r++){
      var cells = block[r].map(function(c){ return String(c).trim().toLowerCase(); });
      if(cells.indexOf("customer") >= 0 && cells.indexOf("product") >= 0 && cells.indexOf("total cost") >= 0){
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
