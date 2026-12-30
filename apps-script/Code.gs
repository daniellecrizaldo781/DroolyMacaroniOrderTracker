/**
 * Drooly Macaroni Order Tracker — Apps Script backend (v6 — adds delete).
 *
 * Two actions, both POSTed as  payload={"action":"...", ...} :
 *   append : add a new order row            {action, date, customer, product, price, qty, paid, mode}
 *   update : set paid / mode / remarks      {action, tab, row, paid, mode, remarks, customer}
 *   delete : remove an order row            {action, tab, row, customer}
 *
 * Deploy: Deploy -> Manage deployments -> pencil -> Version: New version -> Deploy (SAME /exec URL)
 */

var SCRIPT_VERSION = 6;
var MONTH_NAMES = ["january","february","march","april","may","june","july","august","september","october","november","december"];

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
    var action = String(o.action || "append").toLowerCase();
    if(action === "update") return updateRow(o);
    if(action === "delete") return deleteRow(o);
    return appendRow(o);
  }catch(err){
    return out({ok:false, error:String(err && err.message || err), v:SCRIPT_VERSION});
  }
}

/* ---------- update paid / mode on an existing row ---------- */
function updateRow(o){
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = sheetByName(ss, o.tab);
  if(!sheet) return out({ok:false, error:"Sheet tab not found: " + o.tab, v:SCRIPT_VERSION});

  var info = headerOf(sheet);
  if(!info) return out({ok:false, error:"No order header row in " + o.tab, v:SCRIPT_VERSION});
  var C = columnMap(info.header);

  var row = Number(o.row) || 0;
  if(row <= info.headerRow) return out({ok:false, error:"Bad row number: " + o.row, v:SCRIPT_VERSION});

  // the sheet may have shifted since this page loaded — refuse to write the wrong row
  var guard = rowGuard(sheet, row, C, o.customer);
  if(!guard.ok) return out({ok:false, error:guard.error, v:SCRIPT_VERSION});

  if(typeof o.paid !== "undefined"){
    var paid = (o.paid === true || o.paid === "TRUE" || o.paid === "true") ? "TRUE" : "FALSE";
    sheet.getRange(row, C.paid).setValue(paid);
  }
  if(typeof o.mode !== "undefined"){
    sheet.getRange(row, C.mode).setValue(String(o.mode||"").trim());
  }
  if(typeof o.remarks !== "undefined" && C.remarks > 0){
    sheet.getRange(row, C.remarks).setValue(String(o.remarks||"").trim());
  }
  SpreadsheetApp.flush();

  return out({
    ok:true, action:"update", row:row, sheet:sheet.getName(),
    paid: String(sheet.getRange(row, C.paid).getValue()).trim(),
    mode: String(sheet.getRange(row, C.mode).getValue()).trim(),
    remarks: C.remarks > 0 ? String(sheet.getRange(row, C.remarks).getValue()).trim() : "",
    v:SCRIPT_VERSION
  });
}

/* ---------- delete an order row ---------- */
function deleteRow(o){
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = sheetByName(ss, o.tab);
  if(!sheet) return out({ok:false, error:"Sheet tab not found: " + o.tab, v:SCRIPT_VERSION});

  var info = headerOf(sheet);
  if(!info) return out({ok:false, error:"No order header row in " + o.tab, v:SCRIPT_VERSION});
  var C = columnMap(info.header);

  var row = Number(o.row) || 0;
  if(row <= info.headerRow) return out({ok:false, error:"Bad row number: " + o.row, v:SCRIPT_VERSION});

  var guard = rowGuard(sheet, row, C, o.customer);
  if(!guard.ok) return out({ok:false, error:guard.error, v:SCRIPT_VERSION});

  var who = guard.value;
  sheet.deleteRow(row);
  SpreadsheetApp.flush();

  return out({ok:true, action:"delete", row:row, customer:who, sheet:sheet.getName(), v:SCRIPT_VERSION});
}

/* ---------- make sure a row number still points at the order we think ---------- */
function rowGuard(sheet, row, C, expectedCustomer){
  var actual = String(sheet.getRange(row, C.customer).getValue()).trim();
  if(!actual) return {ok:false, error:"Row " + row + " is already empty — refresh the page."};
  if(expectedCustomer && actual !== String(expectedCustomer).trim()){
    return {ok:false, error:"Row " + row + " now holds \"" + actual + "\" instead of \"" + expectedCustomer + "\" — refresh the page and try again."};
  }
  return {ok:true, value:actual};
}

/* ---------- append a new order ---------- */
function appendRow(o){
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var info = locate();
  if(!info.sheet) return out({ok:false, error:"No order tab found (needs Customer + Product).", v:SCRIPT_VERSION});

  var sheet = info.sheet, header = info.header, headerRow = info.headerRow;
  var C = columnMap(header);
  for(var k in C){
    if(k === "remarks") continue;   // optional column
    if(C[k] === -1) return out({ok:false, error:"Header row (row "+headerRow+") has no '"+k+"' column.", v:SCRIPT_VERSION});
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

  var last = sheet.getLastRow();
  var target = Math.max(last, headerRow) + 1;
  for(var r = headerRow + 1; r <= last; r++){
    if(String(sheet.getRange(r, C.customer).getValue()).trim() === ""){ target = r; break; }
  }

  repairValidation(ss, sheet, target, C);

  var width = Math.max(header.length, 9);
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
  if(C.remarks > 0) row[C.remarks-1] = String(o.remarks||"").trim();
  sheet.getRange(target, 1, 1, width).setValues([row]);
  SpreadsheetApp.flush();

  var check = String(sheet.getRange(target, C.customer).getValue()).trim();
  if(check !== customer) return out({ok:false, error:"The sheet rejected this entry (data validation).", v:SCRIPT_VERSION});

  return out({ok:true, action:"append", row:target, sheet:sheet.getName(), price:price, total:total, v:SCRIPT_VERSION});
}

/* ---------- helpers ---------- */
function sheetByName(ss, name){
  var wanted = String(name||"").trim().toLowerCase();
  var sheets = ss.getSheets();
  for(var i=0;i<sheets.length;i++){
    if(sheets[i].getName().trim().toLowerCase() === wanted) return sheets[i];
  }
  return null;
}

function columnMap(header){
  function colOf(name){
    for(var i=0;i<header.length;i++){
      var h = String(header[i]).trim().toLowerCase().replace(/[^a-z ]/g,"");
      if(h === name.toLowerCase()) return i+1;
    }
    return -1;
  }
  return {
    date: colOf("Date"), customer: colOf("Customer"), product: colOf("Product"),
    price: colOf("Price"), qty: colOf("Quantity"), total: colOf("Total Cost"),
    paid: colOf("Payment Status"), mode: colOf("Mode of Payment"),
    remarks: colOf("Remarks")
  };
}

function headerOf(sh){
  var maxRow = Math.min(sh.getLastRow() || 0, 12);
  if(maxRow < 1) return null;
  var maxCol = Math.max(sh.getLastColumn() || 0, 8);
  var block = sh.getRange(1,1,maxRow,maxCol).getValues();
  for(var r=0;r<block.length;r++){
    var cells = block[r].map(function(c){ return String(c).trim().toLowerCase(); });
    if(cells.indexOf("customer") >= 0 && cells.indexOf("product") >= 0 && cells.indexOf("total cost") >= 0){
      return {header: block[r], headerRow: r+1};
    }
  }
  return null;
}

function locate(){
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheets = ss.getSheets();
  // prefer a tab whose name looks like a month (the live order tab)
  var best = null;
  for(var s=0;s<sheets.length;s++){
    var info = headerOf(sheets[s]);
    if(!info) continue;
    var name = sheets[s].getName().toLowerCase();
    var isMonth = MONTH_NAMES.some(function(m){ return name.indexOf(m) >= 0; });
    if(isMonth) return {sheet: sheets[s], header: info.header, headerRow: info.headerRow};
    if(!best) best = {sheet: sheets[s], header: info.header, headerRow: info.headerRow};
  }
  return best || {sheet:null, header:null, headerRow:null};
}

function resellerPrice(ss, customer, product){
  var list = sheetByName(ss, "ProductList");
  if(!list) return 0;
  var rows = list.getDataRange().getValues();
  var head = rows[0], a=-1,b=-1,c=-1;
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

function repairValidation(ss, sheet, row, C){
  var list = sheetByName(ss, "ProductList");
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

function out(obj){
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
