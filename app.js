/* Drooly Macaroni Order Tracker */
(function(){
"use strict";

var API = "https://script.google.com/macros/s/AKfycbyMkslHsRWprOlF2bYybyQb70XlJeuQengmriEXz_W7jbUE3HYQawABitWy-PUpsaN5/exec";
var $ = function(id){ return document.getElementById(id); };
var state = { view:"overview", scope:"month", orders:[], cat:{customers:[],products:[],modes:[],priceMap:{}}, tab:"all" };

/* ---------- money ---------- */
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

/* ---------- data ---------- */
function loadOrders(){
  state.cat = window.CATALOG || state.cat;
  state.orders = (window.ORDERS||[]).map(function(o){
    return {
      date:o.date||"", customer:o.customer||"", product:o.product||"",
      price:num(o.price), qty:num(o.qty), total:num(o.total),
      paid: !!o.paid, mode:o.mode||"",
      fulfillment:o.fulfillment||"", address:o.address||"",
      tab:o.tab||"", tabMonth:o.tabMonth||"", priced:o.priced!==false
    };
  });
  return state.orders;
}

/* ---------- date helpers ---------- */
function todayISO(){
  var d=new Date();
  return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
}
function monthOf(o){
  if(o.date && o.date.length >= 7) return o.date.slice(0,7);
  return o.tabMonth || "";
}
function weekStart(iso){
  var d=new Date(iso+"T00:00:00");
  if(isNaN(d)) return "";
  var off=(d.getDay()+6)%7;
  d.setDate(d.getDate()-off);
  return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
}
function scopeKey(o, scope){
  if(scope==="day") return o.date || "";
  if(scope==="week") return o.date ? weekStart(o.date) : "";
  return monthOf(o);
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
    var f=function(d){return d.toLocaleDateString("en-PH",{month:"short",day:"numeric"});};
    return f(a)+" – "+f(b);
  }
  var dt=new Date(key+"T00:00:00");
  return isNaN(dt)?key:dt.toLocaleDateString("en-PH",{month:"short",day:"numeric"});
}

/* ---------- overview ---------- */
function kpiCard(lab,val,note){
  return '<div class="kpi"><div class="lab">'+lab+'</div><div class="val">'+val+'</div><div class="note">'+(note||"")+'</div></div>';
}
function renderOverview(){
  var scope=state.scope;
  var unit={day:"day",week:"week",month:"month"}[scope];
  $("ovUnitLabel").textContent=unit;
  $("ovSalesUnitLabel").textContent=unit;
  $("ovTopLabel").textContent=unit;

  // aggregate every period that has data
  var agg={};
  state.orders.forEach(function(o){
    var k=scopeKey(o,scope);
    if(!k) return;
    agg[k]=agg[k]||{orders:0,sales:0};
    agg[k].orders++; agg[k].sales+=o.total;
  });
  var keys=Object.keys(agg).sort();
  // open on the current period when it has orders, else the latest period that does
  var cur=currentKey(scope);
  if(!agg[cur] && keys.length) cur=keys[keys.length-1];
  var rows=state.orders.filter(function(o){ return scopeKey(o,scope)===cur; });

  var orders=rows.length, qty=rows.reduce(function(s,o){return s+o.qty;},0),
      sales=rows.reduce(function(s,o){return s+o.total;},0),
      unpaid=rows.filter(function(o){return !o.paid;}),
      unpaidTotal=unpaid.reduce(function(s,o){return s+o.total;},0),
      allSales=state.orders.reduce(function(s,o){return s+o.total;},0);

  $("ovKpis").innerHTML=
    kpiCard("Orders · "+labelFor(cur,scope), orders.toLocaleString(), qty.toLocaleString()+" items")+
    kpiCard("Sales", peso(sales), peso(allSales)+" all time")+
    kpiCard("Unpaid", unpaid.length.toLocaleString(), peso(unpaidTotal)+" to collect")+
    kpiCard("Collection Rate", orders?Math.round((orders-unpaid.length)*100/orders)+"%":"—", "paid vs unpaid");

  keys=keys.slice(-7);
  function barsHtml(field,fmt){
    if(!keys.length) return '<div class="sub">No dated orders yet — the sheet has no Date values, so Daily/Weekly is empty. Orders you add here always carry a date, so these fill in.</div>';
    var max=1; keys.forEach(function(k){ max=Math.max(max,agg[k][field]); });
    var out='<div class="bars">';
    keys.forEach(function(k){
      out+='<div class="brow"><span class="bl">'+labelFor(k,scope)+'</span>'+
        '<span class="btrack"><span class="bfill" style="width:'+Math.round(agg[k][field]/max*100)+'%"></span></span>'+
        '<span class="bv">'+fmt(agg[k][field])+'</span></div>';
    });
    return out+'</div>';
  }
  $("ovOrdersChart").innerHTML=barsHtml("orders",function(v){ return v.toLocaleString()+" ord"; });
  $("ovSalesChart").innerHTML=barsHtml("sales",function(v){ return peso(v); });

  var by={};
  rows.forEach(function(o){
    by[o.customer]=by[o.customer]||{qty:0,sales:0,orders:0};
    by[o.customer].qty+=o.qty; by[o.customer].sales+=o.total; by[o.customer].orders++;
  });
  var list=Object.keys(by).sort(function(a,b){ return by[b].sales-by[a].sales; }).slice(0,10);
  var t='<table class="pretty"><thead><tr><th>Customer</th><th class="n">Orders</th><th class="n">Items</th><th class="n">Sales</th></tr></thead><tbody>';
  list.forEach(function(c){
    t+='<tr><td><b>'+esc(c)+'</b></td><td class="n">'+by[c].orders+'</td><td class="n">'+by[c].qty+'</td><td class="n">'+peso(by[c].sales)+'</td></tr>';
  });
  if(!list.length) t+='<tr><td colspan="4" class="sub">No orders in this '+unit+'.</td></tr>';
  $("ovTop").innerHTML=t+'</tbody></table>';
}

/* ---------- orders ---------- */
function renderOrders(){
  var q=($("ordSearch").value||"").toLowerCase();
  var rows=state.orders.filter(function(o){
    if(state.tab!=="all" && o.tab!==state.tab) return false;
    return !q || o.customer.toLowerCase().indexOf(q)>=0 || o.product.toLowerCase().indexOf(q)>=0;
  }).slice().reverse();
  var html="",tot=0;
  rows.forEach(function(o){
    tot+=o.total;
    var mode=o.mode || (o.fulfillment ? o.fulfillment : "—");
    html+='<tr><td>'+(o.date||"—")+'</td><td class="tabcell">'+esc(o.tab)+'</td>'+
      '<td><b>'+esc(o.customer)+'</b></td><td>'+esc(o.product)+'</td>'+
      '<td class="n">'+(o.priced?peso(o.price):'<span class="muted">no price</span>')+'</td>'+
      '<td class="n">'+o.qty+'</td><td class="n">'+peso(o.total)+'</td>'+
      '<td><span class="tag '+(o.paid?'paid':'unpaid')+'">'+(o.paid?'PAID':'UNPAID')+'</span></td>'+
      '<td>'+esc(mode)+'</td></tr>';
  });
  html+='<tr class="totalrow"><td colspan="6">Total — '+rows.length+' orders</td><td class="n">'+peso(tot)+'</td><td colspan="2"></td></tr>';
  if(!rows.length) html='<tr><td colspan="9" class="sub">No orders found.</td></tr>';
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
  var customers=Object.keys(by);
  var totalSales=customers.reduce(function(s,c){return s+by[c].sales;},0);
  var totalUnpaid=customers.reduce(function(s,c){return s+by[c].unpaidAmt;},0);
  var withBal=customers.filter(function(c){ return by[c].unpaid>0; }).length;

  $("soaKpis").innerHTML=
    kpiCard("Total Sales", peso(totalSales), customers.length+" customers")+
    kpiCard("To Collect", peso(totalUnpaid), withBal+" with balance")+
    kpiCard("Fully Paid", (customers.length-withBal)+" / "+customers.length, "")+
    kpiCard("Collection Rate", totalSales?Math.round((totalSales-totalUnpaid)*100/totalSales)+"%":"—", "");

  var html="";
  customers.sort(function(a,b){ return (by[b].unpaidAmt-by[a].unpaidAmt) || (by[b].sales-by[a].sales); }).forEach(function(c){
    var d=by[c];
    var items=Object.keys(d.items).sort().map(function(p){ return d.items[p]+"× "+esc(p); }).join(" · ");
    var meta=[d.orders+" orders", items];
    if(Object.keys(d.modes).length) meta.push("pays via "+Object.keys(d.modes).join("/"));
    html+='<div class="soa"><div class="soa-head">'+
      '<span class="avatar">'+esc(c.slice(0,1).toUpperCase())+'</span>'+
      '<span><div class="soa-name">'+esc(c)+'</div><div class="soa-meta">'+meta.filter(Boolean).join(" · ")+'</div></span>'+
      '<span class="soa-sum"><span class="v">'+peso(d.unpaidAmt)+'</span><br><span class="l">'+
      (d.unpaid? d.unpaid+' unpaid order'+(d.unpaid>1?'s':'') : 'fully paid')+' · total '+peso(d.sales)+'</span></span></div>';
    if(d.unpaid){
      html+='<div class="soa-body"><table class="pretty"><thead><tr><th>Date</th><th>Sheet tab</th><th>Product</th><th class="n">Qty</th><th class="n">Amount</th></tr></thead><tbody>';
      state.orders.forEach(function(o){
        if(o.customer===c && !o.paid){
          html+='<tr><td>'+(o.date||"—")+'</td><td class="tabcell">'+esc(o.tab)+'</td><td>'+esc(o.product)+'</td><td class="n">'+o.qty+'</td><td class="n">'+peso(o.total)+'</td></tr>';
        }
      });
      html+='</tbody></table></div>';
    }
    html+='</div>';
  });
  if(!customers.length) html='<div class="card"><span class="sub">No orders yet.</span></div>';
  $("soaList").innerHTML=html;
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
    cat.modes.map(function(m){ return '<option>'+esc(m)+'</option>'; }).join('');

  function chosenCustomer(){ return custSel.value==="__custom" ? $("fCustomerText").value.trim() : custSel.value; }
  function chosenProduct(){ return prodSel.value==="__custom" ? $("fProductText").value.trim() : prodSel.value; }

  function autofillPrice(){
    var c=chosenCustomer(), p=chosenProduct(), pm=cat.priceMap||{};
    var key=c+"|"+p;
    if(pm[key]!=null && pm[key]>0){ $("fPrice").value=pm[key]; $("fPriceNote").textContent="reseller price for "+c; }
    else { $("fPriceNote").textContent=""; }
    updateTotal();
  }
  function updateTotal(){
    $("fTotal").textContent=peso(num($("fPrice").value)*num($("fQty").value));
  }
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
    if(!API){ showMsg("✗ No save endpoint configured — the order was NOT saved.",true); return; }
    var payload={
      date:$("fDate").value, customer:customer, product:product,
      price:num($("fPrice").value), qty:num($("fQty").value),
      paid:$("fPaid").checked, mode:$("fMode").value.trim(),
      tab: state.cat.orderTab || ""
    };
    $("addBtn").disabled=true; showMsg("Saving…",false);
    fetch(API,{method:"POST",body:new URLSearchParams({payload:JSON.stringify(payload)})})
      .then(function(r){ return r.text(); })
      .then(function(t){
        var j=null; try{ j=JSON.parse(t); }catch(e){}
        if(!j){ showMsg("✗ Unexpected reply from the sheet: "+t.slice(0,140),true); return; }
        if(j.ok){
          showMsg("✓ Saved to "+j.sheet+" (row "+j.row+"). The dashboard updates on the next sync (≤15 min).",false);
          $("addForm").reset();
          $("fDate").value=todayISO();
          $("fPrice").value=""; $("fQty").value=1; updateTotal();
        }else{
          showMsg("✗ "+(j.error||"Save failed."),true);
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
function boot(){
  loadOrders();
  $("ovUpdated").textContent = window.BAKED_AT ? ("From your Google Sheet · synced "+window.BAKED_AT) : "";
  var tabs=[];
  state.orders.forEach(function(o){ if(o.tab && tabs.indexOf(o.tab)<0) tabs.push(o.tab); });
  var sel=$("ordTab");
  if(sel){
    sel.innerHTML='<option value="all">All sheet tabs</option>'+
      tabs.map(function(t){ return '<option value="'+esc(t)+'">'+esc(t)+'</option>'; }).join('');
    sel.addEventListener("change",function(){ state.tab=sel.value; renderOrders(); });
  }
  initForm();
  render();
}
document.addEventListener("DOMContentLoaded",function(){
  document.querySelectorAll(".tab").forEach(function(b){
    b.addEventListener("click",function(){
      document.querySelectorAll(".tab").forEach(function(x){ x.classList.remove("active"); });
      b.classList.add("active");
      state.view=b.dataset.view;
      ["overview","orders","accounts","add"].forEach(function(v){
        $("view-"+v).classList.toggle("hidden", v!==state.view);
      });
      render();
    });
  });
  document.querySelectorAll(".pills .pill").forEach(function(b){
    b.addEventListener("click",function(){
      document.querySelectorAll(".pills .pill").forEach(function(x){ x.classList.remove("active"); });
      b.classList.add("active");
      state.scope=b.dataset.scope;
      renderOverview();
    });
  });
  $("ordSearch").addEventListener("input",renderOrders);
  boot();
  setInterval(boot, 10*60*1000);
  window.__dmtracker={state:state,boot:boot};
});
})();
