/* Drooly Macaroni Order Tracker */
(function(){
"use strict";

var API = "https://script.google.com/macros/s/AKfycbw1znSDCln43zzTKCZfzfKryrRTYym1K9GduAGXoVUBHyg-NnBLLdLySK37YSfQYMQ/exec";
var $ = function(id){ return document.getElementById(id); };
var state = { view:"overview", scope:"month", ovDate:"", orders:[], cat:{customers:[],products:[],modes:[],priceMap:{}}, tab:"all", ordPeriod:"all", ordPeriodVal:"all", soaCustomer:"all", edits:{}, recentDeletes:{} };

/* ---------- formatting ---------- */
function num(v){
  if (typeof v === "number") return v;
  var n = parseFloat(String(v||"").replace(/[₱,\s]/g,""));
  return isNaN(n) ? 0 : n;
}
function peso(n){
  return "₱" + num(n).toLocaleString("en-PH",{minimumFractionDigits:2,maximumFractionDigits:2});
}
function esc(s){
  return String(s==null?"":s).replace(/[&<>"]/g,function(c){
    return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];
  });
}
/* 2026-11-29 -> November 29, 2026 */
function fmtDate(iso){
  if(!iso) return "—";
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if(!m) return iso;
  return new Date(+m[1], +m[2]-1, +m[3]).toLocaleDateString("en-PH",{month:"long",day:"numeric",year:"numeric"});
}

/* ---------- data ---------- */
function loadOrders(){
  state.cat = window.CATALOG || state.cat;
  state.orders = (window.ORDERS||[]).map(function(o){
    return {
      row:o.row||0, date:o.date||"", customer:o.customer||"", product:o.product||"",
      price:num(o.price), qty:num(o.qty), total:num(o.total),
      paid: !!o.paid, amountPaid:num(o.amountPaid), mode:o.mode||"", remarks:o.remarks||"", tab:o.tab||"", priced:o.priced!==false
    };
  });

  // Re-apply edits already written to the sheet but not yet present in the baked file
  // (the bake only refreshes every 15 min). Each edit carries the bake stamp it was made
  // against; once a newer bake arrives it already contains the change, so the override
  // is dropped. Persisted in localStorage so a page reload keeps showing them.
  var stamp = window.BAKED_AT || "";
  var stored = {};
  try { stored = JSON.parse(localStorage.getItem("dm_edits")||"{}") || {}; } catch(e){ stored = {}; }
  var live = {};
  Object.keys(stored).forEach(function(k){
    var e = stored[k];
    if(e && e.stamp === stamp) live[k] = e;
  });
  state.edits = live;
  Object.keys(live).forEach(function(k){
    var e = live[k];
    var cut = k.lastIndexOf("|");
    var tab = k.slice(0, cut), row = +k.slice(cut+1);
    state.orders.forEach(function(o){
      if(o.tab !== tab || o.row !== row) return;
      if(typeof e.paid !== "undefined") o.paid = e.paid;
      if(typeof e.mode !== "undefined") o.mode = e.mode;
      if(typeof e.remarks !== "undefined") o.remarks = e.remarks;
      if(typeof e.amountPaid !== "undefined") o.amountPaid = e.amountPaid;
    });
  });
  persistEdits();
}

/* ---------- live sync: mirror the sheet every few seconds ---------- */
var liveSeq = 0, liveTimer = null;

function applyLive(data){
  if(!data || !data.ok || !data.rows) return false;
  var typing = document.activeElement && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName)
               && document.activeElement.closest("#ordTable, .soa-body");
  var prev = {};
  state.orders.forEach(function(o){ prev[o.tab+"|"+o.row] = o; });

  state.orders = data.rows.map(function(o){
    return {
      row:o.row, date:o.date||"", customer:o.customer||"", product:o.product||"",
      price:num(o.price), qty:num(o.qty), total:num(o.total),
      paid: !!o.paid, amountPaid:num(o.amountPaid), mode:o.mode||"", remarks:o.remarks||"",
      tab:data.sheet||"", priced:o.priced!==false
    };
  });
  // the feed is authoritative (it already contains anything we wrote), so drop overrides
  state.edits = {};
  persistEdits();

  // keep the tab filter list in step with the sheet
  refreshTabOptions();
  if(!typing) render();
  return true;
}

function liveLoad(){
  if(document.hidden) return;            // don't burn quota on a background tab
  var cb = "dmLive" + (++liveSeq);
  var done = false;
  window[cb] = function(data){
    done = true;
    try { applyLive(data); } catch(e){}
    cleanup();
  };
  function cleanup(){
    try { delete window[cb]; } catch(e){ window[cb] = null; }
    if(tag && tag.parentNode) tag.parentNode.removeChild(tag);
  }
  var tag = document.createElement("script");
  tag.src = API + "?data=1&callback=" + cb + "&t=" + Date.now();
  tag.onerror = function(){ cleanup(); };
  document.body.appendChild(tag);
  setTimeout(function(){ if(!done) cleanup(); }, 15000);
}

function startLiveSync(){
  if(liveTimer) clearInterval(liveTimer);
  liveTimer = setInterval(liveLoad, 30000);
}

function persistEdits(){
  try { localStorage.setItem("dm_edits", JSON.stringify(state.edits)); } catch(e){}
}

/* ---------- periods ---------- */
function todayISO(){
  var d=new Date();
  return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
}
function weekStart(iso){
  var d=new Date(iso+"T00:00:00");
  if(isNaN(d)) return "";
  var off=(d.getDay()+6)%7;
  d.setDate(d.getDate()-off);
  return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
}
function scopeKey(o, scope){
  if(scope==="day") return o.date||"";
  if(scope==="week") return o.date ? weekStart(o.date) : "";
  return (o.date||"").slice(0,7);
}
function currentKey(scope){
  var t=todayISO();
  if(scope==="day") return t;
  if(scope==="week") return weekStart(t);
  return t.slice(0,7);
}
function labelFor(key, scope){
  if(!key) return "No date";
  if(scope==="month"){
    var p=key.split("-");
    return new Date(+p[0], +p[1]-1, 1).toLocaleDateString("en-PH",{month:"long",year:"numeric"});
  }
  if(scope==="week"){
    var a=new Date(key+"T00:00:00"), b=new Date(key+"T00:00:00"); b.setDate(b.getDate()+6);
    var f=function(d){ return d.toLocaleDateString("en-PH",{month:"short",day:"numeric"}); };
    return f(a)+" – "+f(b);
  }
  return fmtDate(key);
}

/* ---------- overview ---------- */
function remainingOf(o){ return Math.max(0, num(o.total) - Math.min(num(o.amountPaid), num(o.total))); }
function payState(o){
  if(num(o.total) > 0 && num(o.amountPaid) >= num(o.total) - 0.005) return "paid";
  if(num(o.amountPaid) > 0) return "partial";
  return "unpaid";
}
function payCell(o){
  var st = payState(o);
  var paid = Math.min(num(o.amountPaid), num(o.total));
  var label = st==="paid" ? "Paid ✓" : (st==="partial" ? "Part paid" : "Unpaid");
  var sub = st==="paid" ? peso(o.total)
          : (st==="partial" ? peso(paid)+" of "+peso(o.total) : "tap to pay");
  return '<button type="button" class="payset '+st+'" data-tab="'+esc(o.tab)+'" data-row="'+o.row+'" title="Record a payment">'+
    '<b>'+label+'</b><span>'+sub+'</span></button>';
}

function balanceCell(o){
  var paid = Math.min(num(o.amountPaid), num(o.total));
  var rem = remainingOf(o);
  if(paid <= 0) return peso(rem);
  if(rem <= 0.005) return '<b>₱0.00</b><div class="payamt">of '+peso(o.total)+' · settled</div>';
  return '<b>'+peso(rem)+'</b><div class="payamt">of '+peso(o.total)+' · '+peso(paid)+' paid</div>';
}

function kpiCard(lab,val,note){
  return '<div class="kpi"><div class="lab">'+lab+'</div><div class="val">'+val+'</div><div class="note">'+(note||"")+'</div></div>';
}
function renderOverview(){
  var scope=state.scope;
  var agg={};
  state.orders.forEach(function(o){
    var k=scopeKey(o,scope);
    if(!k) return;
    agg[k]=agg[k]||{orders:0,sales:0};
    agg[k].orders++; agg[k].sales+=o.total;
  });
  var keys=Object.keys(agg).sort();
  var cur=currentKey(scope);
  if(scope==="day" && state.ovDate && agg[state.ovDate]) cur=state.ovDate;
  if(!agg[cur] && keys.length) cur=keys[keys.length-1];

  var rows=state.orders.filter(function(o){ return scopeKey(o,scope)===cur; });
  var orders=rows.length,
      qty=rows.reduce(function(s,o){ return s+o.qty; },0),
      sales=rows.reduce(function(s,o){ return s+o.total; },0),
      unpaid=rows.filter(function(o){ return !o.paid; }),
      unpaidAmt=unpaid.reduce(function(s,o){ return s+o.total; },0),
      allSales=state.orders.reduce(function(s,o){ return s+o.total; },0);

  $("ovKpis").innerHTML=
    kpiCard("Orders · "+labelFor(cur,scope), orders.toLocaleString(), qty.toLocaleString()+" item"+(qty===1?"":"s"))+
    kpiCard("Sales", peso(sales), peso(allSales)+" all time")+
    kpiCard("Unpaid", unpaid.length.toLocaleString(), peso(unpaidAmt)+" to collect")+
    kpiCard("Collection Rate", orders ? Math.round((orders-unpaid.length)*100/orders)+"%" : "—", "paid vs unpaid");
}

/** Overview: dates dropdown, only while Daily is selected. */
function renderOvDates(){
  var sel = $("ovDate");
  if(!sel) return;
  if(state.scope !== "day"){
    sel.classList.add("hidden");
    sel.innerHTML = "";
    return;
  }
  var dates = [];
  state.orders.forEach(function(o){ if(o.date && dates.indexOf(o.date) < 0) dates.push(o.date); });
  dates.sort().reverse();
  if(!dates.length){ sel.classList.add("hidden"); sel.innerHTML = ""; return; }
  if(dates.indexOf(state.ovDate) < 0) state.ovDate = dates[0];
  sel.classList.remove("hidden");
  sel.innerHTML = dates.map(function(d){
    return '<option value="'+d+'"'+(d===state.ovDate?" selected":"")+'>'+esc(fmtDate(d))+'</option>';
  }).join('');
}

/* ---------- orders ---------- */
function inOrderPeriod(o){
  if(state.ordPeriod === "all" || state.ordPeriodVal === "all") return true;
  var d = o.date || "";
  if(!d) return false;
  if(state.ordPeriod === "day")   return d === state.ordPeriodVal;
  if(state.ordPeriod === "week")  return weekStart(d) === state.ordPeriodVal;
  return d.slice(0,7) === state.ordPeriodVal;
}

/** Fill the single period dropdown (only shown when a period chip is active). */
function renderPeriodOptions(){
  var sel = $("ordPeriodVal");
  if(!sel) return;
  if(state.ordPeriod === "all"){
    state.ordPeriodVal = "all";
    sel.classList.add("hidden");
    sel.innerHTML = "";
    return;
  }
  var vals = [];
  state.orders.forEach(function(o){
    if(!o.date) return;
    var k = state.ordPeriod === "day" ? o.date
          : state.ordPeriod === "week" ? weekStart(o.date)
          : o.date.slice(0,7);
    if(k && vals.indexOf(k) < 0) vals.push(k);
  });
  vals.sort().reverse();

  sel.classList.remove("hidden");
  if(state.ordPeriodVal === "all" || vals.indexOf(state.ordPeriodVal) < 0) state.ordPeriodVal = vals[0] || "all";
  sel.innerHTML = vals.map(function(v){
    return '<option value="'+v+'"'+(v===state.ordPeriodVal?" selected":"")+'>'+esc(labelFor(v, state.ordPeriod))+'</option>';
  }).join('') || '<option value="all">No dates</option>';
}

function modeOptions(selected){
  var modes=["Cash","Gcash","Maribank"];
  (state.cat.modes||[]).forEach(function(m){ if(modes.indexOf(m)<0) modes.push(m); });
  var out='<option value="">—</option>';
  modes.forEach(function(m){
    out+='<option value="'+esc(m)+'"'+(m===selected?" selected":"")+'>'+esc(m)+'</option>';
  });
  return out;
}
function renderOrders(){
  var rows=state.orders.filter(function(o){ return inOrderPeriod(o); })
    .sort(function(x,y){ return (x.date||"").localeCompare(y.date||"") || x.row-y.row; })
    .reverse();
  var html="",tot=0,rem=0;
  rows.forEach(function(o){
    tot+=o.total; rem+=remainingOf(o);
    html+='<tr data-row="'+o.row+'">'+
      '<td>'+fmtDate(o.date)+'</td>'+
      '<td><b>'+esc(o.customer)+'</b></td><td>'+esc(o.product)+'</td>'+
      '<td class="n">'+(o.priced?peso(o.price):'<span class="muted">no price</span>')+'</td>'+
      '<td class="n">'+o.qty+'</td><td class="n">'+balanceCell(o)+'</td>'+
      '<td>'+payCell(o)+'</td>'+
      '<td><select class="modesel" data-tab="'+esc(o.tab)+'" data-row="'+o.row+'">'+modeOptions(o.mode)+'</select></td>'+
      '<td><input type="text" class="reminput" data-tab="'+esc(o.tab)+'" data-row="'+o.row+'" value="'+esc(o.remarks)+'" placeholder="add note…"></td>'+
      '<td><button type="button" class="delbtn" data-tab="'+esc(o.tab)+'" data-row="'+o.row+'" data-cust="'+esc(o.customer)+'" title="Delete this order">🗑</button></td>'+
      '</tr>';
  });
  html+='<tr class="totalrow"><td colspan="5">Outstanding — '+rows.length+' order'+(rows.length===1?"":"s")+
    ' <span class="payamt">billed '+peso(tot)+'</span></td><td class="n">'+peso(rem)+'</td><td colspan="4"></td></tr>';
  if(!rows.length) html='<tr><td colspan="10" class="sub">No orders found.</td></tr>';
  $("ordTable").querySelector("tbody").innerHTML=html;
}

/* ---------- statement of account ---------- */
function renderSOA(){
  var by={};
  state.orders.forEach(function(o){
    by[o.customer]=by[o.customer]||{orders:0,sales:0,unpaid:0,unpaidAmt:0,items:{},modes:{}};
    var c=by[o.customer];
    c.orders++; c.sales+=o.total;
    if(!o.paid){ c.unpaid++; c.unpaidAmt+=o.total; }
    c.items[o.product]=(c.items[o.product]||0)+o.qty;
    if(o.mode) c.modes[o.mode]=1;
  });
  var customers=Object.keys(by).sort(function(a,b){ return by[b].unpaidAmt-by[a].unpaidAmt; });
  var totalSales=customers.reduce(function(s,c){ return s+by[c].sales; },0);
  var totalUnpaid=customers.reduce(function(s,c){ return s+by[c].unpaidAmt; },0);

  // scope the KPI strip to the selected customer chip
  if(state.soaCustomer!=="all" && by[state.soaCustomer]){
    var cc = by[state.soaCustomer];
    var mineAll = state.orders.filter(function(o){ return o.customer===state.soaCustomer; });
    var paidAmt = mineAll.reduce(function(s2,o){ return s2 + Math.min(num(o.amountPaid), num(o.total)); },0);
    var remainAmt = Math.max(0, cc.sales - paidAmt);
    $("soaKpis").innerHTML=
      kpiCard("Sales · "+state.soaCustomer, peso(cc.sales), mineAll.length+" orders")+
      kpiCard("Paid", peso(paidAmt), Math.round(paidAmt/(cc.sales||1)*100)+"% settled")+
      kpiCard("Remaining", peso(remainAmt), cc.unpaid+" order"+(cc.unpaid===1?"":"s")+" open")+
      kpiCard("Collection Rate", cc.sales ? Math.round(paidAmt/cc.sales*100)+"%" : "—", "of this customer");
  }else{
    var withBal=customers.filter(function(c){ return by[c].unpaid>0; }).length;
    $("soaKpis").innerHTML=
      kpiCard("Total Sales", peso(totalSales), customers.length+" customers")+
      kpiCard("To Collect", peso(totalUnpaid), withBal+" with balance")+
      kpiCard("Fully Paid", (customers.length-withBal)+" / "+customers.length, "")+
      kpiCard("Collection Rate", totalSales ? Math.round((totalSales-totalUnpaid)*100/totalSales)+"%" : "—", "");
  }

  if(state.soaCustomer!=="all" && customers.indexOf(state.soaCustomer)<0) state.soaCustomer="all";

  var chips='<button class="chip'+(state.soaCustomer==="all"?" active":"")+'" data-cust="all">All <span class="c">'+customers.length+'</span></button>';
  customers.forEach(function(c){
    chips+='<button class="chip'+(state.soaCustomer===c?" active":"")+'" data-cust="'+esc(c)+'">'+esc(c)+
      '<span class="c">'+peso(by[c].unpaidAmt)+'</span></button>';
  });
  $("soaChips").innerHTML=chips;

  var show = state.soaCustomer==="all" ? customers : [state.soaCustomer];
  var html="";
  show.forEach(function(c){
    var d=by[c];
    var items=Object.keys(d.items).sort().map(function(p){ return d.items[p]+"× "+esc(p); }).join(" · ");
    var meta=[d.orders+" orders", items];
    if(Object.keys(d.modes).length) meta.push("pays via "+Object.keys(d.modes).join("/"));
    if(d.partCount) meta.push(d.partCount+" part-paid");
    var notes=[];
    state.orders.forEach(function(o){ if(o.customer===c && o.remarks && notes.indexOf(o.remarks)<0) notes.push(o.remarks); });
    if(notes.length) meta.push("📝 "+notes.join(" · "));

    var custOrders = state.orders.filter(function(o){ return o.customer===c; });
    d.paidAmt = custOrders.reduce(function(s2,o){ return s2 + Math.min(num(o.amountPaid), num(o.total)); },0);
    d.remaining = Math.max(0, d.sales - d.paidAmt);
    d.partCount = custOrders.filter(function(o){ return payState(o)==="partial"; }).length;

    var mine = state.orders.filter(function(o){ return o.customer===c; })
      .sort(function(a,b){ return (a.date||"").localeCompare(b.date||"") || a.row-b.row; });

    var openCount = custOrders.filter(function(o){ return remainingOf(o) > 0.005; }).length;
    var custRemain = custOrders.reduce(function(s2,o){ return s2 + remainingOf(o); },0);

    html+='<div class="soa"><div class="soa-head">'+
      '<span class="avatar">'+esc(c.slice(0,1).toUpperCase())+'</span>'+
      '<span><div class="soa-name">'+esc(c)+'</div><div class="soa-meta">'+meta.filter(Boolean).join(" · ")+'</div></span>'+
      '<span class="soa-money">'+
        '<span class="m"><span class="l">Paid</span><br><span class="v">'+peso(d.paidAmt)+'</span></span>'+
        '<span class="m rem"><span class="l">Remaining</span><br><span class="v">'+peso(d.remaining)+'</span></span>'+
        '<span class="m"><span class="l">Total</span><br><span class="v">'+peso(d.sales)+'</span></span>'+
      '</span></div>';

    if(custRemain > 0.005){
      html+='<div class="soa-cmp">'+
        '<b>Record a payment</b>'+
        '<input type="number" class="cmpAmt" data-cust="'+esc(c)+'" step="0.01" min="0" placeholder="Amount ₱">'+
        '<button type="button" class="quickbtn cmpFull" data-cust="'+esc(c)+'">Full balance '+peso(custRemain)+'</button>'+
        '<select class="cmpMode">'+modeOptions("").replace('<option value="">—</option>','<option value="">Payment type</option>')+'</select>'+
        '<button type="button" class="btn btn-primary cmpApply" data-cust="'+esc(c)+'">Apply to balance</button>'+
        '<span class="sub cmpMsg" data-cust="'+esc(c)+'"></span>'+
        '<span class="sub" style="margin-left:auto">spread over '+openCount+' open order'+(openCount===1?"":"s")+', oldest first</span>'+
      '</div>';
    }

    if(mine.length){
      // group by date so every order from the same day sits together under one subtotal
      var groups=[];
      mine.forEach(function(o){
        if(!groups.length || groups[groups.length-1].date!==o.date) groups.push({date:o.date, items:[]});
        groups[groups.length-1].items.push(o);
      });
      html+='<div class="soa-body"><table class="pretty"><thead><tr>'+
        '<th>Product</th><th class="n">Qty</th><th class="n">Balance</th><th class="n">Amount Paid</th><th>Status</th><th>Mode of Payment</th><th>Remarks</th>'+
        '</tr></thead><tbody>';
      groups.forEach(function(g){
        var sub=g.items.reduce(function(s,o){ return s+o.total; },0);
        var gpaid = g.items.reduce(function(s2,o){ return s2 + Math.min(num(o.amountPaid), num(o.total)); },0);
        var grem  = g.items.reduce(function(s2,o){ return s2 + remainingOf(o); },0);
        html+='<tr class="tgroup"><td colspan="2"><b>'+fmtDate(g.date)+'</b> <span class="sub">· '+g.items.length+' order'+(g.items.length>1?"s":"")+'</span></td>'+
          '<td class="n">'+peso(grem)+'<div class="payamt">of '+peso(sub)+'</div></td><td class="n">'+peso(gpaid)+'</td><td colspan="3"></td></tr>';
        g.items.forEach(function(o){
          html+='<tr><td class="ind">'+esc(o.product)+'</td><td class="n">'+o.qty+'</td><td class="n">'+balanceCell(o)+'</td>'+
            '<td class="n"><input type="number" class="payinput" step="0.01" min="0" data-tab="'+esc(o.tab)+'" data-row="'+o.row+'" value="'+(num(o.amountPaid)||0)+'"></td>'+
            '<td>'+payCell(o)+'</td>'+
            '<td><select class="modesel" data-tab="'+esc(o.tab)+'" data-row="'+o.row+'">'+modeOptions(o.mode)+'</select></td>'+
            '<td><input type="text" class="reminput" data-tab="'+esc(o.tab)+'" data-row="'+o.row+'" value="'+esc(o.remarks)+'" placeholder="add note…"></td></tr>';
        });
      });
      var shown=mine.reduce(function(s,o){ return s+o.total; },0);
      var paidShown = mine.reduce(function(s2,o){ return s2 + Math.min(num(o.amountPaid), num(o.total)); },0);
      var remShown  = mine.reduce(function(s2,o){ return s2 + remainingOf(o); },0);
      html+='<tr class="totalrow"><td>Outstanding · '+mine.length+' order'+(mine.length>1?"s":"")+
        ' <span class="payamt">billed '+peso(shown)+'</span></td><td class="n"></td><td class="n">'+peso(remShown)+'</td><td class="n">'+peso(paidShown)+'</td><td colspan="3"></td></tr>';
      html+='</tbody></table></div>';
    }else{
      html+='<div class="soa-body"><span class="sub">No orders for this customer.</span></div>';
    }
    html+='</div>';
  });
  if(!customers.length) html='<div class="card"><span class="sub">No orders yet.</span></div>';
  $("soaList").innerHTML=html;
}

/* ---------- save paid / mode back to the sheet ---------- */
function saveRowChange(tab, row, patch, ctrl){
  if(!API){ return; }
  if(ctrl){ ctrl.disabled=true; ctrl.classList.add("saving"); }
  fetch(API,{method:"POST",body:new URLSearchParams({payload:JSON.stringify({
    action:"update", tab:tab, row:row, customer:patch.customer||"", paid:patch.paid, mode:patch.mode,
    remarks:patch.remarks, paidAmount:(typeof patch.paidAmount!=="undefined"?patch.paidAmount:undefined)
  })})})
    .then(function(r){ return r.text(); })
    .then(function(t){
      var j=null; try{ j=JSON.parse(t); }catch(e){}
      if(!j || !j.ok){ toast("✗ "+(j&&j.error ? j.error : "Could not save change"),true); return; }
      // remember it, then reflect locally
      var key = tab+"|"+row;
      state.edits[key] = state.edits[key] || {stamp: window.BAKED_AT || ""};
      state.edits[key].stamp = window.BAKED_AT || "";
      if(typeof patch.paid!=="undefined") state.edits[key].paid = (String(j.paid).toUpperCase()==="TRUE"||j.paid===true);
      if(typeof patch.mode!=="undefined") state.edits[key].mode = j.mode||"";
      if(typeof patch.remarks!=="undefined") state.edits[key].remarks = j.remarks||"";
      if(typeof patch.paidAmount!=="undefined"){
        state.edits[key].amountPaid = num(j.amountPaid);
        state.edits[key].paid = String(j.paid).toUpperCase()==="TRUE";
      }
      state.orders.forEach(function(o){
        if(o.tab===tab && o.row===row){
          if(typeof patch.paid!=="undefined"){
            var pv = String(j.paid).trim().toUpperCase();
            o.paid = (j.paid===true || pv==="TRUE" || pv==="1");
          }
          if(typeof patch.mode!=="undefined") o.mode = j.mode||"";
          if(typeof patch.remarks!=="undefined") o.remarks = j.remarks||"";
          if(typeof patch.paidAmount!=="undefined"){
            o.amountPaid = num(j.amountPaid);
            o.paid = String(j.paid).toUpperCase()==="TRUE";
          }
        }
      });
      persistEdits();
      toast("Saved to sheet");
      render();
      liveLoad();
    })
    .catch(function(){ toast("✗ Network error while saving",true); })
    .then(function(){ if(ctrl){ ctrl.disabled=false; ctrl.classList.remove("saving"); } });
}
var toastTimer=null;
function toast(msg, isErr){
  var el=$("toast");
  if(!el){
    el=document.createElement("div"); el.id="toast"; document.body.appendChild(el);
  }
  el.textContent=msg;
  el.className="toast show"+(isErr?" err":"");
  clearTimeout(toastTimer);
  toastTimer=setTimeout(function(){ el.className="toast"; }, 2200);
}

/* ---------- apply one payment across a customer's whole balance ---------- */
function customerRemaining(customer){
  return state.orders.filter(function(o){ return o.customer===customer; })
    .reduce(function(s2,o){ return s2 + remainingOf(o); }, 0);
}

function applyCustomerPayment(customer, amount, mode, btn, msgEl){
  if(!API) return;
  amount = num(amount);
  if(amount <= 0){ if(msgEl) msgEl.textContent = "Enter an amount greater than zero."; return; }
  var total = customerRemaining(customer);
  if(amount > total + 0.005){
    if(!confirm("That is more than the "+customer+" balance of "+peso(total)+".\nApply only "+peso(total)+"?")) return;
    amount = total;
  }
  if(btn){ btn.disabled = true; btn.classList.add("saving"); }
  if(msgEl) msgEl.textContent = "Saving…";

  function done(j){
    if(btn){ btn.disabled = false; btn.classList.remove("saving"); }
    if(!j || !j.ok){ if(msgEl) msgEl.textContent = "✗ " + (j && j.error ? j.error : "Could not apply payment"); return; }
    toast("Payment of "+peso(amount)+" applied");
    liveLoad();
    setTimeout(function(){ render(); }, 600);
  }

  // preferred path: one server call that spreads it oldest-first
  fetch(API,{method:"POST",body:new URLSearchParams({payload:JSON.stringify({
    action:"payCustomer", customer:customer, amount:amount, mode:mode
  })})})
    .then(function(r){ return r.text(); })
    .then(function(txt){
      var j=null; try{ j=JSON.parse(txt); }catch(e){}
      // old script version does not know this action -> allocate on the client instead
      if(!j || !j.ok && /Customer and product are required/i.test(j && j.error || "")){
        return applyCustomerPaymentFallback(customer, amount, mode, done, msgEl);
      }
      done(j);
    })
    .catch(function(){ applyCustomerPaymentFallback(customer, amount, mode, done, msgEl); });
}

/** Fallback: write each order one by one (works with an older Apps Script). */
function applyCustomerPaymentFallback(customer, amount, mode, done, msgEl){
  var open = state.orders
    .filter(function(o){ return o.customer===customer && remainingOf(o) > 0.005; })
    .sort(function(a,b){ return (a.date||"").localeCompare(b.date||"") || a.row-b.row; });
  var left = amount, i = 0;

  function step(){
    if(left <= 0.005 || i >= open.length){ done({ok:true}); return; }
    var o = open[i++];
    var take = Math.min(remainingOf(o), left);
    if(msgEl) msgEl.textContent = "Saving… "+i+" of "+open.length;
    fetch(API,{method:"POST",body:new URLSearchParams({payload:JSON.stringify({
      action:"update", tab:o.tab, row:o.row, customer:o.customer,
      paidAmount:num(o.amountPaid)+take, mode:mode
    })})})
      .then(function(r){ return r.text(); })
      .then(function(txt){
        var j=null; try{ j=JSON.parse(txt); }catch(e){}
        if(j && j.ok){ left -= take; o.amountPaid = num(j.amountPaid); o.paid = String(j.paid).toUpperCase()==="TRUE"; }
        step();
      })
      .catch(function(){ done({ok:false, error:"Network error"}); });
  }
  step();
}

/* ---------- delete an order ---------- */
function deleteOrder(tab, row, customer, btn){
  if(!API) return;
  // a re-render can fire the click twice; never delete the shifted row underneath
  var lockKey = tab+"|"+row;
  if(state.recentDeletes[lockKey] && (Date.now()-state.recentDeletes[lockKey]) < 15000) return;
  if(!confirm("Delete this order?\n\n"+customer+" — row "+row+" of "+tab+"\n\nThis removes it from your spreadsheet.")) return;
  if(btn){ btn.disabled=true; btn.classList.add("saving"); }
  fetch(API,{method:"POST",body:new URLSearchParams({payload:JSON.stringify({
    action:"delete", tab:tab, row:row, customer:customer
  })})})
    .then(function(r){ return r.text(); })
    .then(function(txt){
      var j=null; try{ j=JSON.parse(txt); }catch(e){}
      if(!j || !j.ok){ toast("✗ "+(j&&j.error?j.error:"Could not delete"),true); return; }
      // drop it locally and shift the rows below it up by one
      state.orders = state.orders.filter(function(o){ return !(o.tab===tab && o.row===row); });
      state.orders.forEach(function(o){ if(o.tab===tab && o.row>row) o.row--; });
      var shifted={};
      Object.keys(state.edits).forEach(function(k){
        var parts=k.split("|"), ktab=parts[0], krow=+parts[1];
        var nk = (ktab===tab && krow>row) ? ktab+"|"+(krow-1) : k;
        if(ktab===tab && krow===row) return;
        shifted[nk]=state.edits[k];
      });
      state.edits=shifted;
      persistEdits();
      state.recentDeletes[lockKey]=Date.now();
      toast("Order deleted");
      liveLoad();
      render();
    })
    .catch(function(){ toast("✗ Network error while deleting",true); })
    .then(function(){ if(btn){ btn.disabled=false; btn.classList.remove("saving"); } });
}


/* ---------- payment popup ---------- */
var payCtx = null;

function findOrder(tab, row){
  var hit = null;
  state.orders.forEach(function(o){ if(o.tab===tab && o.row===row) hit = o; });
  return hit;
}

function openPayModal(o){
  if(!o) return;
  payCtx = o;
  var modes = ["Cash","Gcash","Maribank"].concat((state.cat.modes||[]).filter(function(m){
    return ["Cash","Gcash","Maribank"].indexOf(m) < 0;
  }));
  $("payMode").innerHTML = '<option value="">—</option>' + modes.map(function(m){
    return '<option value="'+esc(m)+'"'+(m===o.mode?" selected":"")+'>'+esc(m)+'</option>';
  }).join('');
  var remain = remainingOf(o);
  $("payAmount").value = remain > 0 ? remain : num(o.total);
  $("payTitle").textContent = "Record payment — " + o.customer;
  $("payMeta").textContent = o.product + " · " + fmtDate(o.date) + " · total " + peso(o.total) +
    (num(o.amountPaid) > 0 ? " · already paid " + peso(o.amountPaid) : "");
  $("payMsg").textContent = "";
  updatePayPreview();
  $("payModal").classList.add("show");
  $("payModal").setAttribute("aria-hidden","false");
  setTimeout(function(){ $("payAmount").focus(); $("payAmount").select(); }, 50);
}

function closePayModal(){
  payCtx = null;
  $("payModal").classList.remove("show");
  $("payModal").setAttribute("aria-hidden","true");
}

function updatePayPreview(){
  if(!payCtx) return;
  var amt = num($("payAmount").value);
  var total = num(payCtx.total);
  var after = Math.min(amt, total);
  var remain = Math.max(0, total - after);
  var label = remain <= 0.005 ? "fully paid" : (after > 0 ? "partly paid" : "unpaid");
  $("payResult").innerHTML = "Paying <b>"+peso(amt)+"</b> → "+label+
    " · settled <b>"+peso(after)+"</b> · remaining <b>"+peso(remain)+"</b>";
}

function savePayment(){
  if(!payCtx || !API) return;
  var amt = num($("payAmount").value);
  var mode = $("payMode").value;
  var ctx = payCtx;
  $("paySave").disabled = true;
  $("payMsg").textContent = "Saving…";
  $("payMsg").className = "msg";
  fetch(API,{method:"POST",body:new URLSearchParams({payload:JSON.stringify({
    action:"update", tab:ctx.tab, row:ctx.row, customer:ctx.customer,
    paidAmount:amt, mode:mode
  })})})
    .then(function(r){ return r.text(); })
    .then(function(txt){
      var j=null; try{ j=JSON.parse(txt); }catch(e){}
      if(!j || !j.ok){ $("payMsg").textContent = "✗ "+(j&&j.error?j.error:"Could not save payment"); $("payMsg").className="msg err"; return; }
      state.orders.forEach(function(o){
        if(o.tab===ctx.tab && o.row===ctx.row){
          o.amountPaid = num(j.amountPaid);
          o.paid = String(j.paid).toUpperCase()==="TRUE";
          if(typeof j.mode !== "undefined") o.mode = j.mode||"";
        }
      });
      closePayModal();
      toast("Payment saved");
      render();
      liveLoad();
    })
    .catch(function(){ $("payMsg").textContent = "✗ Network error"; $("payMsg").className="msg err"; })
    .then(function(){ $("paySave").disabled = false; });
}

/* ---------- add order form ---------- */
function initForm(){
  var cat=state.cat;
  $("fDate").value=todayISO();
  $("fDate").max=(new Date().getFullYear()+1)+"-12-31";

  var custSel=$("fCustomer"), prodSel=$("fProduct"), modeSel=$("fMode");
  custSel.innerHTML='<option value="">— pick a customer —</option>'+
    cat.customers.map(function(c){ return '<option>'+esc(c)+'</option>'; }).join('')+
    '<option value="__custom">Other…</option>';
  prodSel.innerHTML='<option value="">— pick a product —</option>'+
    cat.products.map(function(p){ return '<option>'+esc(p)+'</option>'; }).join('')+
    '<option value="__custom">Other…</option>';
  modeSel.innerHTML='<option value="">—</option>'+
    ["Cash","Gcash","Maribank"].concat((cat.modes||[]).filter(function(m){
      return ["Cash","Gcash","Maribank"].indexOf(m)<0;
    })).map(function(m){ return '<option>'+esc(m)+'</option>'; }).join('');

  function chosenCustomer(){ return custSel.value==="__custom" ? $("fCustomerText").value.trim() : custSel.value; }
  function chosenProduct(){ return prodSel.value==="__custom" ? $("fProductText").value.trim() : prodSel.value; }

  function autofillPrice(){
    var c=chosenCustomer(), p=chosenProduct(), pm=cat.priceMap||{};
    var price=pm[c+"|"+p];
    var priceEl=$("fPrice");
    if(price!=null && price>0){
      priceEl.value=price;
      priceEl.readOnly=true; priceEl.classList.add("locked");
      $("fPriceNote").textContent="fixed reseller price";
    }else{
      priceEl.readOnly=false; priceEl.classList.remove("locked");
      $("fPriceNote").textContent="no reseller price — type one";
    }
    updateTotal();
  }
  function updateTotal(){ $("fTotal").textContent=peso(num($("fPrice").value)*num($("fQty").value)); }

  custSel.addEventListener("change",function(){
    $("fCustomerText").classList.toggle("hidden", custSel.value!=="__custom");
    autofillPrice();
  });
  prodSel.addEventListener("change",function(){
    $("fProductText").classList.toggle("hidden", prodSel.value!=="__custom");
    autofillPrice();
  });
  ["fCustomerText","fProductText","fPrice","fQty"].forEach(function(id){
    $(id).addEventListener("input",function(){
      if(id==="fCustomerText"||id==="fProductText") autofillPrice(); else updateTotal();
    });
  });
  updateTotal();

  $("addForm").addEventListener("submit",function(ev){
    ev.preventDefault();
    var customer=chosenCustomer(), product=chosenProduct();
    if(!customer||!product){ showMsg("Customer and product are required.",true); return; }
    if(!API){ showMsg("✗ No save endpoint configured.",true); return; }
    var payload={
      action:"append",
      date:$("fDate").value, customer:customer, product:product,
      price:num($("fPrice").value), qty:num($("fQty").value),
      paid:$("fPaid").checked, mode:$("fMode").value.trim(), remarks:($("fRemarks")||{}).value||""
    };
    $("addBtn").disabled=true; showMsg("Saving…",false);
    fetch(API,{method:"POST",body:new URLSearchParams({payload:JSON.stringify(payload)})})
      .then(function(r){ return r.text(); })
      .then(function(t){
        var j=null; try{ j=JSON.parse(t); }catch(e){}
        if(j && j.ok){
          showMsg("Order saved.",false);
          liveLoad();
          $("addForm").reset();
          $("fDate").value=todayISO();
          $("fQty").value=1;
          if($("fRemarks")) $("fRemarks").value="";
          $("fPrice").value=""; $("fPrice").readOnly=true; $("fPrice").classList.add("locked");
          $("fPriceNote").textContent="fixed reseller price";
          updateTotal();
        }else{
          showMsg("✗ "+(j && j.error ? j.error : "Save failed."),true);
        }
      })
      .catch(function(){ showMsg("✗ Network error while saving.",true); })
      .then(function(){ $("addBtn").disabled=false; });
  });
  function showMsg(m,err){ var el=$("addMsg"); el.textContent=m; el.className="msg "+(err?"err":"ok"); }
}

/* ---------- navigation ---------- */
function render(){
  if(state.view==="overview") renderOverview();
  else if(state.view==="orders") renderOrders();
  else if(state.view==="accounts") renderSOA();
}
function refreshTabOptions(){
  renderPeriodOptions();
}

function boot(){
  loadOrders();
  refreshTabOptions();
  if(!state.__formInit){ initForm(); state.__formInit = true; }
  render();
  liveLoad();
  startLiveSync();
}
document.addEventListener("DOMContentLoaded",function(){
  document.querySelectorAll(".tab").forEach(function(b){
    b.addEventListener("click",function(){
      document.querySelectorAll(".tab").forEach(function(x){ x.classList.remove("active"); });
      b.classList.add("active");
      state.view=b.dataset.view;
      ["overview","orders","accounts"].forEach(function(v){
        $("view-"+v).classList.toggle("hidden", v!==state.view);
      });
      render();
    });
  });
  document.querySelectorAll(".scope .pill").forEach(function(b){
    b.addEventListener("click",function(){
      document.querySelectorAll(".scope .pill").forEach(function(x){ x.classList.remove("active"); });
      b.classList.add("active");
      state.scope=b.dataset.scope;
      renderOvDates();
      renderOverview();
    });
  });
  $("ovDate").addEventListener("change",function(){ state.ovDate=this.value; renderOverview(); });
  $("ordChips").addEventListener("click",function(ev){
    var chip = ev.target.closest(".chip");
    if(!chip || !chip.dataset.p) return;
    document.querySelectorAll("#ordChips .chip").forEach(function(c){ c.classList.remove("active"); });
    chip.classList.add("active");
    state.ordPeriod = chip.dataset.p;
    state.ordPeriodVal = "all";
    renderPeriodOptions();
    renderOrders();
  });
  $("ordPeriodVal").addEventListener("change",function(){ state.ordPeriodVal=this.value; renderOrders(); });

  // paid checkbox / mode select (orders + SOA tables)
  document.addEventListener("change",function(ev){
    var t=ev.target;
    var o0 = findOrder(t.dataset.tab, +t.dataset.row);
    if(t.classList.contains("payinput")){
      saveRowChange(t.dataset.tab, +t.dataset.row, {paidAmount:num(t.value), customer:o0?o0.customer:""}, t);
    }else if(t.classList.contains("modesel")){
      saveRowChange(t.dataset.tab, +t.dataset.row, {mode:t.value, customer:o0?o0.customer:""}, t);
    }else if(t.classList.contains("reminput")){
      saveRowChange(t.dataset.tab, +t.dataset.row, {remarks:t.value, customer:o0?o0.customer:""}, t);
    }
  });

  document.addEventListener("click",function(ev){
    var apply = ev.target.closest(".cmpApply");
    if(apply){
      var card = apply.closest(".soa");
      var amtEl = card.querySelector(".cmpAmt"), modeEl = card.querySelector(".cmpMode"), msgEl = card.querySelector(".cmpMsg");
      applyCustomerPayment(apply.dataset.cust, amtEl.value, modeEl.value, apply, msgEl);
      return;
    }
    var full = ev.target.closest(".cmpFull");
    if(full){
      var card2 = full.closest(".soa");
      card2.querySelector(".cmpAmt").value = customerRemaining(full.dataset.cust);
      return;
    }
    var payBtn=ev.target.closest(".payset");
    if(payBtn){ var po=findOrder(payBtn.dataset.tab, +payBtn.dataset.row); if(po) openPayModal(po); return; }
    var btn=ev.target.closest(".delbtn");
    if(btn) deleteOrder(btn.dataset.tab, +btn.dataset.row, btn.dataset.cust, btn);
  });

  // SOA customer chips
  $("payClose").addEventListener("click", closePayModal);
  $("payCancel").addEventListener("click", closePayModal);
  $("payModal").addEventListener("click", function(ev){ if(ev.target === $("payModal")) closePayModal(); });
  $("payAmount").addEventListener("input", updatePayPreview);
  $("paySave").addEventListener("click", savePayment);
  $("payFull").addEventListener("click", function(){
    if(!payCtx) return; $("payAmount").value = remainingOf(payCtx); updatePayPreview();
  });
  document.querySelector('.quickbtn[data-q="half"]').addEventListener("click", function(){
    if(!payCtx) return; $("payAmount").value = Math.round(remainingOf(payCtx)/2*100)/100; updatePayPreview();
  });
  document.querySelector('.quickbtn[data-q="clear"]').addEventListener("click", function(){
    $("payAmount").value = 0; updatePayPreview();
  });
  document.addEventListener("keydown", function(ev){
    if(ev.key === "Escape" && $("payModal").classList.contains("show")) closePayModal();
  });

  $("soaChips").addEventListener("click",function(ev){
    var b=ev.target.closest(".chip");
    if(!b || !b.dataset.cust) return;
    state.soaCustomer=b.dataset.cust;
    renderSOA();
  });

  boot();
  document.addEventListener("visibilitychange", function(){ if(!document.hidden) liveLoad(); });
  window.__dmtracker={state:state,boot:boot,liveLoad:liveLoad,applyLive:applyLive};
});
})();
