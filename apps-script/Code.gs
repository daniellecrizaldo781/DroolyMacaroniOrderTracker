/**
 * Drooly Macaroni Order Tracker — Apps Script backend (v10 — pay a whole customer balance).
 *
 * v8 adds a live data feed (JSONP) so the page shows sheet edits/deletes in seconds.
 *
 * Fixes vs v6:
 *  - never overwrites the sheet's Price (VLOOKUP) / Total Cost (D*E) formulas
 *  - writes Payment Status as a real checkbox (boolean + checkbox validation)
 *  - new "repair" action restores formulas + checkboxes on rows created by older versions
 *
 * v9 adds an "Amount Paid" column (created automatically) so an order can be part-paid.
 *     Payment Status = TRUE only when Amount Paid >= Total Cost.
 *
 * Actions (POST  payload={"action":"...", ...}):
 *   append : {action,date,customer,product,price,qty,paid,mode,remarks}
 *   update : {action,tab,row,paid,mode,remarks,customer}
 *   delete : {action,tab,row,customer}
 *   repair : {action:"repair"}   (also runs automatically on append)
 *
 * Deploy: Deploy -> Manage deployments -> pencil -> Version: New version -> Deploy (SAME /exec URL)
 */

var SCRIPT_VERSION = 10;
var MONTH_NAMES = ["january","february","march","april","may","june","july","august","september","october","november","december"];

function doGet(e){
  var params = (e && e.parameter) || {};

  // live feed for the dashboard: /exec?data=1&callback=dmLive
  if(params.data){
    var payload = livePayload();
    var js = JSON.stringify(payload);
    if(params.callback){
      return ContentService.createTextOutput(params.callback + "(" + js + ");")
        .setMimeType(ContentService.MimeType.JAVASCRIPT);
    }
    return ContentService.createTextOutput(js).setMimeType(ContentService.MimeType.JSON);
  }

  var info = locate();
  return out({
    ok: true, service: "drooly-order-tracker", v: SCRIPT_VERSION,
    sheet: info.sheet ? info.sheet.getName() : null,
    headerRow: info.headerRow || null,
    headers: info.header || null,
    tabs: SpreadsheetApp.getActiveSpreadsheet().getSheets().map(function(s){ return s.getName(); })
  });
}

/**
 * Every order currently in the sheet, with its real row number, so the page can
 * mirror the sheet exactly (new rows appear, deleted rows disappear).
 */
function livePayload(){
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var info = locate();
  if(!info.sheet) return {ok:false, error:"No order tab found.", v:SCRIPT_VERSION};

  var sheet = info.sheet, headerRow = info.headerRow, C = columnMap(info.header);
  if(C.amountPaid === -1) C.amountPaid = ensureAmountPaidColumn(sheet, headerRow);
  var last = sheet.getLastRow();
  if(last <= headerRow) return {ok:true, sheet:sheet.getName(), stamp:new Date().getTime(), rows:[], v:SCRIPT_VERSION};

  var width = Math.max(sheet.getLastColumn(), 9);
  var block = sheet.getRange(headerRow + 1, 1, last - headerRow, width).getValues();
  var tz = ss.getSpreadsheetTimeZone() || Session.getScriptTimeZone();

  function isoDate(v){
    if(v instanceof Date) return Utilities.formatDate(v, tz, "yyyy-MM-dd");
    var t = String(v||"").trim();
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
    return m ? m[1]+"-"+m[2]+"-"+m[3] : "";
  }

  var rows = [];
  for(var i=0;i<block.length;i++){
    var r = block[i];
    var customer = String(r[C.customer-1]||"").trim();
    if(!customer) continue;
    var price = C.price > 0 ? Number(r[C.price-1])||0 : 0;
    var qty   = C.qty > 0 ? Number(r[C.qty-1])||0 : 0;
    var total = C.total > 0 ? Number(r[C.total-1])||0 : price*qty;
    if(!total) total = price*qty;
    rows.push({
      row: headerRow + 1 + i,
      date: isoDate(C.date > 0 ? r[C.date-1] : ""),
      customer: customer,
      product: C.product > 0 ? String(r[C.product-1]||"").trim() : "",
      price: Math.round(price*100)/100,
      qty: qty,
      total: Math.round(total*100)/100,
      paid: C.paid > 0 ? isChecked(r[C.paid-1]) : false,
      amountPaid: C.amountPaid > 0 ? (Number(r[C.amountPaid-1])||0) : 0,
      mode: C.mode > 0 ? String(r[C.mode-1]||"").trim() : "",
      remarks: C.remarks > 0 ? String(r[C.remarks-1]||"").trim() : "",
      priced: price > 0
    });
  }
  return {ok:true, sheet:sheet.getName(), stamp:new Date().getTime(), rows:rows, v:SCRIPT_VERSION};
}

function doPost(e){
  try{
    var raw = e && e.parameter ? e.parameter.payload : null;
    if(!raw) return out({ok:false, error:"Missing payload.", v:SCRIPT_VERSION});
    var o = JSON.parse(raw);
    var action = String(o.action || "append").toLowerCase();
    if(action === "update") return updateRow(o);
    if(action === "delete") return deleteRow(o);
    if(action === "repair") return repairSheet(o);
    if(action === "payCustomer") return payCustomer(o);
    return appendRow(o);
  }catch(err){
    return out({ok:false, error:String(err && err.message || err), v:SCRIPT_VERSION});
  }
}

/* ---------- append a new order ---------- */
function appendRow(o){
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var info = locate();
  if(!info.sheet) return out({ok:false, error:"No order tab found (needs Customer + Product).", v:SCRIPT_VERSION});

  var sheet = info.sheet, header = info.header, headerRow = info.headerRow;
  var C = columnMap(header);
  if(C.amountPaid === -1) C.amountPaid = ensureAmountPaidColumn(sheet, headerRow);
  for(var k in C){
    if(k === "remarks" || k === "amountPaid") continue;   // optional
    if(C[k] === -1) return out({ok:false, error:"Header row (row "+headerRow+") has no '"+k+"' column.", v:SCRIPT_VERSION});
  }

  var customer = String(o.customer||"").trim();
  var product  = String(o.product||"").trim();
  var date     = String(o.date||"").trim();
  if(!customer || !product) return out({ok:false, error:"Customer and product are required.", v:SCRIPT_VERSION});

  var qty  = Number(o.qty)||0;
  var rp   = resellerPrice(ss, customer, product);
  var manualPrice = Number(o.price)||0;

  // first empty row from the header down (reuses gaps left by deletions)
  var last = sheet.getLastRow();
  var target = Math.max(last, headerRow) + 1;
  for(var r = headerRow + 1; r <= last; r++){
    if(String(sheet.getRange(r, C.customer).getValue()).trim() === ""){ target = r; break; }
  }

  repairRowValidation(ss, sheet, target, C);

  sheet.getRange(target, C.date).setValue(date);
  sheet.getRange(target, C.customer).setValue(customer);
  sheet.getRange(target, C.product).setValue(product);
  sheet.getRange(target, C.qty).setValue(qty);

  // Price: keep the sheet's own lookup formula whenever the pair exists in ProductList
  if(C.price > 0){
    if(rp > 0 || manualPrice <= 0){
      sheet.getRange(target, C.price).setFormula('=IFERROR(VLOOKUP(' + colLetter(C.customer) + target + '&"-"&' + colLetter(C.product) + target + ', ProductList!D:E, 2, FALSE),"")');
    }else{
      sheet.getRange(target, C.price).setValue(manualPrice);
    }
  }
  // Total Cost: formula, not a value
  if(C.total > 0){
    sheet.getRange(target, C.total).setFormula('=IF(' + colLetter(C.price) + target + '="","",' + colLetter(C.price) + target + '*' + colLetter(C.qty) + target + ')');
  }
  // Payment Status + Amount Paid
  if(C.amountPaid > 0){
    var wanted = (typeof o.paidAmount !== "undefined") ? Number(o.paidAmount)||0
               : ((o.paid === true || o.paid === "TRUE" || o.paid === "true") ? (rp>0?rp:manualPrice)*qty : 0);
    setAmountPaid(sheet, target, C, wanted);
  }else{
    setPaid(sheet, target, C.paid, o.paid);
  }
  if(C.mode > 0)    sheet.getRange(target, C.mode).setValue(String(o.mode||"").trim());
  if(C.remarks > 0) sheet.getRange(target, C.remarks).setValue(String(o.remarks||"").trim());

  SpreadsheetApp.flush();

  var check = String(sheet.getRange(target, C.customer).getValue()).trim();
  if(check !== customer) return out({ok:false, error:"The sheet rejected this entry (data validation).", v:SCRIPT_VERSION});

  return out({
    ok:true, action:"append", row:target, sheet:sheet.getName(),
    price: rp>0 ? rp : manualPrice, total: (rp>0?rp:manualPrice)*qty,
    v:SCRIPT_VERSION
  });
}

/* ---------- update paid / mode / remarks on an existing row ---------- */
function updateRow(o){
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = sheetByName(ss, o.tab);
  if(!sheet) return out({ok:false, error:"Sheet tab not found: " + o.tab, v:SCRIPT_VERSION});

  var info = headerOf(sheet);
  if(!info) return out({ok:false, error:"No order header row in " + o.tab, v:SCRIPT_VERSION});
  var C = columnMap(info.header);
  if(C.amountPaid === -1) C.amountPaid = ensureAmountPaidColumn(sheet, info.headerRow);

  var row = Number(o.row) || 0;
  if(row <= info.headerRow) return out({ok:false, error:"Bad row number: " + o.row, v:SCRIPT_VERSION});

  var guard = rowGuard(sheet, row, C, o.customer);
  if(!guard.ok) return out({ok:false, error:guard.error, v:SCRIPT_VERSION});

  if(typeof o.paidAmount !== "undefined"){
    setAmountPaid(sheet, row, C, o.paidAmount);
  }else if(typeof o.paid !== "undefined" && o.paid === false){
    if(C.amountPaid > 0) sheet.getRange(row, C.amountPaid).setValue(0);
    setPaid(sheet, row, C.paid, false);
  }else if(typeof o.paid !== "undefined"){
    // marking paid without an amount = settle the full balance
    setAmountPaid(sheet, row, C, totalOf(sheet, row, C));
  }
  if(typeof o.mode !== "undefined")    sheet.getRange(row, C.mode).setValue(String(o.mode||"").trim());
  if(typeof o.remarks !== "undefined" && C.remarks > 0) sheet.getRange(row, C.remarks).setValue(String(o.remarks||"").trim());

  SpreadsheetApp.flush();

  return out({
    ok:true, action:"update", row:row, sheet:sheet.getName(),
    paid: isChecked(sheet.getRange(row, C.paid).getValue()) ? "TRUE" : "FALSE",
    amountPaid: C.amountPaid > 0 ? (Number(sheet.getRange(row, C.amountPaid).getValue())||0) : 0,
    total: totalOf(sheet, row, C),
    mode: String(sheet.getRange(row, C.mode).getValue()).trim(),
    remarks: C.remarks > 0 ? String(sheet.getRange(row, C.remarks).getValue()).trim() : "",
    v:SCRIPT_VERSION
  });
}

/* ---------- apply one payment across a whole customer balance (oldest order first) ---------- */
function payCustomer(o){
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var info = locate();
  if(!info.sheet) return out({ok:false, error:"No order tab found.", v:SCRIPT_VERSION});

  var sheet = info.sheet, headerRow = info.headerRow, C = columnMap(info.header);
  if(C.amountPaid === -1) C.amountPaid = ensureAmountPaidColumn(sheet, headerRow);

  var customer = String(o.customer||"").trim();
  var amount = Number(o.amount)||0;
  if(!customer) return out({ok:false, error:"Customer is required.", v:SCRIPT_VERSION});
  if(amount <= 0) return out({ok:false, error:"Enter an amount greater than zero.", v:SCRIPT_VERSION});

  var last = sheet.getLastRow();
  var open = [];
  for(var r = headerRow + 1; r <= last; r++){
    if(String(sheet.getRange(r, C.customer).getValue()).trim() !== customer) continue;
    var total = totalOf(sheet, r, C);
    var paid  = C.amountPaid > 0 ? (Number(sheet.getRange(r, C.amountPaid).getValue())||0) : 0;
    if(total - paid <= 0.005) continue;
    open.push({row:r, total:total, paid:paid, date:new Date(sheet.getRange(r, C.date).getValue()).getTime()||0});
  }
  if(!open.length) return out({ok:false, error:"Nothing outstanding for " + customer + ".", v:SCRIPT_VERSION});

  open.sort(function(a,b){ return (a.date-b.date) || (a.row-b.row); });   // oldest first

  var left = amount, touched = [];
  for(var i=0;i<open.length && left > 0.005;i++){
    var it = open[i];
    var rem = Math.max(0, it.total - it.paid);
    var take = Math.min(rem, left);
    setAmountPaid(sheet, it.row, C, it.paid + take);
    if(C.mode > 0 && o.mode) sheet.getRange(it.row, C.mode).setValue(String(o.mode).trim());
    touched.push({row:it.row, applied:Math.round(take*100)/100});
    left -= take;
  }
  SpreadsheetApp.flush();

  return out({
    ok:true, action:"payCustomer", customer:customer,
    applied: Math.round((amount-left)*100)/100,
    unapplied: Math.round(left*100)/100,
    rows: touched, sheet:sheet.getName(), v:SCRIPT_VERSION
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

/* ---------- repair: restore formulas + checkboxes on rows written by old versions ---------- */
function repairSheet(o){
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var info = locate();
  if(!info.sheet) return out({ok:false, error:"No order tab found.", v:SCRIPT_VERSION});
  var sheet = info.sheet, headerRow = info.headerRow, C = columnMap(info.header);

  var last = sheet.getLastRow();
  var fixedPrice = 0, fixedCheck = 0;
  for(var r = headerRow + 1; r <= last; r++){
    if(!String(sheet.getRange(r, C.customer).getValue()).trim()) continue;
    if(C.price > 0 && !sheet.getRange(r, C.price).getFormula()){
      sheet.getRange(r, C.price).setFormula('=IFERROR(VLOOKUP(' + colLetter(C.customer) + r + '&"-"&' + colLetter(C.product) + r + ', ProductList!D:E, 2, FALSE),"")');
      fixedPrice++;
    }
    if(C.total > 0 && !sheet.getRange(r, C.total).getFormula()){
      sheet.getRange(r, C.total).setFormula('=IF(' + colLetter(C.price) + r + '="","",' + colLetter(C.price) + r + '*' + colLetter(C.qty) + r + ')');
    }
    if(C.paid > 0){
      // normalise the whole column: text "TRUE"/"FALSE" -> real checkbox + boolean
      var pr = sheet.getRange(r, C.paid);
      var pv = pr.getValue();
      var wantBool = isChecked(pv);
      if(!isCheckbox(pr) || typeof pv !== "boolean"){
        setPaid(sheet, r, C.paid, wantBool);
        fixedCheck++;
      }
    }
  }
  SpreadsheetApp.flush();
  return out({ok:true, action:"repair", sheet:sheet.getName(), rowsFixedFormulas:fixedPrice, rowsFixedCheckbox:fixedCheck, v:SCRIPT_VERSION});
}

/* ---------- helpers ---------- */
function colLetter(n){
  var s = "";
  while(n > 0){ var m = (n-1) % 26; s = String.fromCharCode(65+m) + s; n = Math.floor((n-1)/26); }
  return s;
}

function isChecked(v){
  return v === true || String(v).trim().toUpperCase() === "TRUE";
}

function isCheckbox(range){
  var dv = range.getDataValidation();
  return !!(dv && dv.getCriteriaType && String(dv.getCriteriaType()).indexOf("CHECKBOX") >= 0);
}

/** Force the cell to be a real checkbox holding a boolean. */
function checkbox(range){
  range.setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
}

function setPaid(sheet, row, col, value){
  if(!col || col < 1) return;
  var range = sheet.getRange(row, col);
  if(!isCheckbox(range)) checkbox(range);
  range.setValue(isChecked(value === true || value === "TRUE" || value === "true"));
}

function repairRowValidation(ss, sheet, row, C){
  var list = sheetByName(ss, "ProductList");
  if(!list) return;
  sheet.getRange(row, C.customer).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInRange(list.getRange("A2:A1000"), true)
      .setAllowInvalid(false).setHelpText("Pick a customer from ProductList.").build());
  sheet.getRange(row, C.product).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInRange(list.getRange("B2:B1000"), true)
      .setAllowInvalid(false).setHelpText("Pick a product from ProductList.").build());
}

function rowGuard(sheet, row, C, expectedCustomer){
  var actual = String(sheet.getRange(row, C.customer).getValue()).trim();
  if(!actual) return {ok:false, error:"Row " + row + " is already empty — refresh the page."};
  if(expectedCustomer && actual !== String(expectedCustomer).trim()){
    return {ok:false, error:"Row " + row + " now holds \"" + actual + "\" instead of \"" + expectedCustomer + "\" — refresh the page and try again."};
  }
  return {ok:true, value:actual};
}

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
    remarks: colOf("Remarks"), amountPaid: colOf("Amount Paid")
  };
}

/**
 * Make sure the sheet has an "Amount Paid" column; returns its 1-based index (0 = n/a).
 */
function ensureAmountPaidColumn(sheet, headerRow){
  var header = sheet.getRange(headerRow, 1, 1, Math.max(sheet.getLastColumn(), 9)).getValues()[0];
  for(var i=0;i<header.length;i++){
    if(String(header[i]).trim().toLowerCase() === "amount paid") return i+1;
  }
  var col = header.length + 1;
  var cell = sheet.getRange(headerRow, col);
  cell.setValue("Amount Paid");
  cell.setFontWeight("bold");
  return col;
}

/** Read the money value of a row's Total Cost (formula results included). */
function totalOf(sheet, row, C){
  var t = C.total > 0 ? Number(sheet.getRange(row, C.total).getValue()) : 0;
  return isNaN(t) ? 0 : t;
}

/**
 * Write how much has been paid on a row; the checkbox follows automatically.
 * paidAmount < total  -> checkbox FALSE (part paid)
 * paidAmount >= total -> checkbox TRUE  (settled)
 */
function setAmountPaid(sheet, row, C, amount){
  var total = totalOf(sheet, row, C);
  var amt = Math.max(0, Number(amount) || 0);
  if(C.amountPaid > 0){
    sheet.getRange(row, C.amountPaid).setValue(Math.round(amt*100)/100);
  }
  setPaid(sheet, row, C.paid, total > 0 ? (amt >= total - 0.005) : amt > 0);
  return amt;
}

function headerOf(sh){
  var maxRow = Math.min(sh.getLastRow() || 0, 12);
  if(maxRow < 1) return null;
  var maxCol = Math.max(sh.getLastColumn() || 0, 9);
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
  var MONTH_NAMES = (typeof MONTH_NAMES !== "undefined" && MONTH_NAMES) ? MONTH_NAMES :
    ["january","february","march","april","may","june","july","august","september","october","november","december"];
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheets = ss.getSheets();
  var best = null;
  for(var s=0;s<sheets.length;s++){
    var info = headerOf(sheets[s]);
    if(!info) continue;
    var name = sheets[s].getName().toLowerCase();
    var months = MONTH_NAMES || [];
    var isMonth = months.some(function(m){ return name.indexOf(m) >= 0; });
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

function out(obj){
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
