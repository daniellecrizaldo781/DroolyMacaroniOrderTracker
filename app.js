/* Drooly Macaroni Order Tracker */
(function(){
"use strict";

var API = ""; // Apps Script /exec URL — set after you deploy apps-script/Code.gs (README §setup)
var $ = function(id){ return document.getElementById(id); };
var state = { view:"overview", scope:"day", orders:[] };

/* ---------- data ---------- */
/* Orders are baked into data/orders.js by the GitHub Action (scripts/bake.py),
   which re-reads the Google Sheet every 15 minutes and commits. */
function loadOrders(){
  return Promise.resolve().then(function(){
    state.orders = (window.ORDERS||[]).map(function(o){
      var paid = String(o.paid).toUpperCase();
      return {
        date:o.date||"", customer:o.customer||"", product:o.product||"",
        price:Number(o.price)||0, qty:Number(o.qty)||0, total:Number(o.total)||0,
        paid: paid==="TRUE"||paid==="PAID"||paid==="\u2713",
        mode:o.mode||""
      };
    });
    return state.orders;
  });
}
function num(v){
  if (typeof v === "number") return v;
  var n = parseFloat(String(v||"").replace(/[₱,\s]/g,""));
  return isNaN(n) ? 0 : n;
}
function peso(n){
  return "₱" + num(n).toLocaleString("en-PH",{minimumFractionDigits:2,maximumFractionDigits:2});
}

/* ---------- data ---------- */
/* Orders are baked into data/orders.js by the GitHub Action (scripts/bake.py). */

/* ---------- helpers ---------- */
function todayISO(){ var d=new Date(); return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0"); }
function keyFor(o,scope){
  var d=o.date||todayISO();
  if(scope==="month") return d.slice(0,7);
  if(scope==="week"){
    var dt=new Date(d+"T00:00:00");
    if(isNaN(dt)) return d;
    var day=(dt.getDay()+6)%7; // Monday=0
    dt.setDate(dt.getDate()-day);
    var m=String(dt.getMonth()+1).padStart(2,"0"),da=String(dt.getDate()).padStart(2,"0");
    return dt.getFullYear()+"-"+m+"-"+da;
  }
  return d;
}
function labelFor(key,scope){
  if(scope==="month") return new Date(key+"-01T00:00:00").toLocaleDateString("en-PH",{month:"long",year:"numeric"});
  if(scope==="week"){
    var a=new Date(key+"T00:00:00"),b=new Date(key+"T00:00:00");b.setDate(b.getDate()+6);
    var f=function(d){return d.toLocaleDateString("en-PH",{month:"short",day:"numeric"});};
    return f(a)+" – "+f(b);
  }
  var dt=new Date(key+"T00:00:00");
  return isNaN(dt)?key:dt.toLocaleDateString("en-PH",{month:"short",day:"numeric"});
}
function scoped(scope){
  var now=new Date(),t=todayISO();
  if(scope==="month") return t.slice(0,7);
  if(scope==="week") return keyFor({date:t},"week");
  return t;
}
function inScope(o,scope){
  if(scope==="all") return true;
  if(!o.date) return scope==="day"; // undated rows count as today
  return keyFor(o,scope)===scoped(scope);
}

/* ---------- views ---------- */
function kpiCard(lab,val,note){
  return '<div class="kpi"><div class="lab">'+lab+'</div><div class="val">'+val+'</div><div class="note">'+(note||"")+'</div></div>';
}

function renderOverview(){
  var scope=state.scope, rows=state.orders.filter(function(o){return inScope(o,scope);});
  var unit={day:"day",week:"week",month:"month"}[scope];
  $("ovUnitLabel").textContent=unit;
  $("ovSalesUnitLabel").textContent=unit;
  $("ovTopLabel").textContent=unit;

  var orders=rows.length, qty=rows.reduce(function(s,o){return s+o.qty;},0),
      sales=rows.reduce(function(s,o){return s+o.total;},0),
      unpaid=rows.filter(function(o){return !o.paid;}),
      unpaidTotal=unpaid.reduce(function(s,o){return s+o.total;},0);

  var html="";
  html+=kpiCard("Orders",orders.toLocaleString(),qty.toLocaleString()+" items");
  html+=kpiCard("Sales",peso(sales),"");
  html+=kpiCard("Unpaid Orders",unpaid.length.toLocaleString(),peso(unpaidTotal)+" to collect");
  html+=kpiCard("Collection Rate",orders?Math.round((orders-unpaid.length)*100/orders)+"%":"—","paid vs unpaid");
  $("ovKpis").innerHTML=html;

  // charts: last 7 periods
  function periodAgg(keyFn){
    var m={};
    state.orders.forEach(function(o){
      var k=keyFn(o);
      if(k==="__na") return;
      m[k]=m[k]||{orders:0,sales:0};
      m[k].orders++;m[k].sales+=o.total;
    });
    var keys=Object.keys(m).sort();
    return {m:m,keys:keys.slice(-7)};
  }
  function barHtml(keys,m,field,fmt){
    var max=1;keys.forEach(function(k){max=Math.max(max,m[k][field]);});
    var out='<div class="bars">';
    keys.forEach(function(k){
      var v=m[k][field],pct=Math.round(v/max*100);
      out+='<div class="brow"><span class="bl">'+labelFor(k,state.scope)+'</span>'+
           '<span class="btrack"><span class="bfill" style="width:'+pct+'%"></span></span>'+
           '<span class="bv">'+fmt(v)+'</span></div>';
    });
    if(!keys.length) out+='<div class="sub">No dated orders yet — add the order date in the sheet or via Add Order.</div>';
    return out+"</div>";
  }
  var agg=periodAgg(function(o){ return o.date?keyFor(o,state.scope):"__na"; });
  $("ovOrdersChart").innerHTML=barHtml(agg.keys,agg.m,"orders",function(v){return v.toLocaleString()+" orders";});
  $("ovSalesChart").innerHTML=barHtml(agg.keys,agg.m,"sales",function(v){return peso(v);});

  // top customers in scope
  var by={};
  rows.forEach(function(o){
    by[o.customer]=by[o.customer]||{qty:0,sales:0,orders:0};
    by[o.customer].qty+=o.qty;by[o.customer].sales+=o.total;by[o.customer].orders++;
  });
  var list=Object.keys(by).sort(function(a,b){return by[b].sales-by[a].sales;}).slice(0,10);
  var t='<table class="pretty"><thead><tr><th>Customer</th><th class="n">Orders</th><th class="n">Items</th><th class="n">Sales</th></tr></thead><tbody>';
  list.forEach(function(c){
    t+='<tr><td><b>'+c+'</b></td><td class="n">'+by[c].orders+'</td><td class="n">'+by[c].qty+'</td><td class="n">'+peso(by[c].sales)+'</td></tr>';
  });
  if(!list.length) t+='<tr><td colspan="4" class="sub">No orders in this '+unit+'.</td></tr>';
  t+='</tbody></table>';
  $("ovTop").innerHTML=t;
}

function renderOrders(){
  var q=($("ordSearch").value||"").toLowerCase();
  var rows=state.orders.filter(function(o){
    return !q||o.customer.toLowerCase().indexOf(q)>=0||o.product.toLowerCase().indexOf(q)>=0;
  }).slice().reverse();
  var tb=$("ordTable").querySelector("tbody");
  var html="",tot=0;
  rows.forEach(function(o){
    tot+=o.total;
    html+='<tr><td>'+(o.date||"—")+'</td><td><b>'+o.customer+'</b></td><td>'+o.product+'</td>'+
      '<td class="n">'+peso(o.price)+'</td><td class="n">'+o.qty+'</td><td class="n">'+peso(o.total)+'</td>'+
      '<td><span class="tag '+(o.paid?'paid':'unpaid')+'">'+(o.paid?'PAID':'UNPAID')+'</span></td>'+
      '<td>'+(o.mode||"—")+'</td></tr>';
  });
  html+='<tr class="totalrow"><td colspan="5">Total ('+rows.length+' orders)</td><td class="n">'+peso(tot)+'</td><td colspan="2"></td></tr>';
  if(!rows.length) html='<tr><td colspan="8" class="sub">No orders found.</td></tr>';
  tb.innerHTML=html;
}

function renderSOA(){
  var by={};
  state.orders.forEach(function(o){
    by[o.customer]=by[o.customer]||{orders:0,sales:0,unpaid:0,unpaidAmt:0,items:{},modes:{}};
    var c=by[o.customer];
    c.orders++;c.sales+=o.total;
    if(!o.paid){c.unpaid++;c.unpaidAmt+=o.total;}
    c.items[o.product]=(c.items[o.product]||0)+o.qty;
    if(o.mode)c.modes[o.mode]=1;
  });
  var customers=Object.keys(by);
  var totalSales=customers.reduce(function(s,c){return s+by[c].sales;},0);
  var totalUnpaid=customers.reduce(function(s,c){return s+by[c].unpaidAmt;},0);
  var paidC=customers.filter(function(c){return by[c].unpaid===0;}).length;

  $("soaKpis").innerHTML=
    kpiCard("Total Sales",peso(totalSales),customers.length+" customers")+
    kpiCard("Total to Collect",peso(totalUnpaid),customers.filter(function(c){return by[c].unpaid>0;}).length+" with balance")+
    kpiCard("Fully Paid Customers",paidC+" / "+customers.length,"")+
    kpiCard("Collection Rate",totalSales?Math.round((totalSales-totalUnpaid)*100/totalSales)+"%":"—","");

  var html="";
  customers.sort(function(a,b){return by[b].unpaidAmt-by[a].unpaidAmt;}).forEach(function(c){
    var d=by[c];
    var items=Object.keys(d.items).sort().map(function(p){return d.items[p]+"× "+p;}).join(" · ");
    html+='<div class="soa"><div class="soa-head">'+
      '<span class="avatar">'+c.slice(0,1).toUpperCase()+'</span>'+
      '<span><div class="soa-name">'+c+'</div>'+
      '<div class="soa-meta">'+d.orders+' orders · '+items+(Object.keys(d.modes).length?' · pays via '+Object.keys(d.modes).join("/"):'')+'</div></span>'+
      '<span class="soa-sum"><span class="v">'+peso(d.unpaidAmt)+'</span><br><span class="l">'+
      (d.unpaid? d.unpaid+' unpaid order'+(d.unpaid>1?'s':'') : 'fully paid')+' · total '+peso(d.sales)+'</span></span></div>';
    if(d.unpaid){
      html+='<div class="soa-body"><table class="pretty"><thead><tr><th>Date</th><th>Product</th><th class="n">Qty</th><th class="n">Amount</th></tr></thead><tbody>';
      state.orders.forEach(function(o){
        if(o.customer===c&&!o.paid){
          html+='<tr><td>'+(o.date||"—")+'</td><td>'+o.product+'</td><td class="n">'+o.qty+'</td><td class="n">'+peso(o.total)+'</td></tr>';
        }
      });
      html+='</tbody></table></div>';
    }
    html+='</div>';
  });
  if(!customers.length) html='<div class="card"><span class="sub">No orders yet.</span></div>';
  $("soaList").innerHTML=html;
}

/* ---------- add order ---------- */
function initForm(){
  $("fDate").value=todayISO();
  $("fDate").max=(new Date().getFullYear()+1)+"-12-31";
  var prod=$("fProduct"), price=$("fPrice");
  prod.addEventListener("change",function(){
    var opt=prod.selectedOptions[0];
    if(prod.value==="__custom"){$("fCustomWrap").classList.remove("hidden");price.value="";}
    else{$("fCustomWrap").classList.add("hidden");if(opt&&opt.dataset.price)price.value=opt.dataset.price;}
    updateTotal();
  });
  function updateTotal(){
    $("fTotal").textContent=peso(num(price.value)*num($("fQty").value));
  }
  price.addEventListener("input",updateTotal);
  $("fQty").addEventListener("input",updateTotal);
  updateTotal();

  $("addForm").addEventListener("submit",function(ev){
    ev.preventDefault();
    var name=$("fCustomer").value.trim();
    var product=prod.value==="__custom"?$("fCustomProduct").value.trim():prod.value;
    if(!name||!product){showMsg("Customer and product are required.",true);return;}
    var payload={
      date:$("fDate").value,
      customer:name,
      product:product,
      price:num(price.value),
      qty:num($("fQty").value),
      paid:$("fPaid").checked,
      mode:$("fMode").value.trim()
    };
    $("addBtn").disabled=true;showMsg("Saving…",false);
    fetch(API,{method:"POST",body:new URLSearchParams({payload:JSON.stringify(payload)})})
      .then(function(r){return r.text().then(function(t){return {ok:r.ok,t:t};});})
      .then(function(res){
        var j=null;try{j=JSON.parse(res.t);}catch(e){}
        if(j&&j.ok){
          showMsg("✓ Saved to your spreadsheet — reloading…",false);
          setTimeout(function(){ refresh(); },900);
        }else{
          showMsg("✗ "+(j&&j.error?j.error:"Could not reach the save endpoint. Is the Apps Script deployed?"),true);
        }
      })
      .catch(function(){ showMsg("✗ Network error while saving.",true); })
      .then(function(){ $("addBtn").disabled=false; });
  });
  function showMsg(m,err){var el=$("addMsg");el.textContent=m;el.className="msg "+(err?"err":"ok");}
}

/* ---------- nav / refresh ---------- */
function render(){
  if(state.view==="overview") renderOverview();
  else if(state.view==="orders") renderOrders();
  else if(state.view==="accounts") renderSOA();
}
function refresh(){
  $("ovUpdated").textContent = window.BAKED_AT ? ("Data from your sheet · synced " + window.BAKED_AT) : "Loading…";
  loadOrders().then(function(){ render(); }).catch(function(){
    $("ovUpdated").textContent = "Could not load the baked data.";
  });
}
document.addEventListener("DOMContentLoaded",function(){
  document.querySelectorAll(".tab").forEach(function(b){
    b.addEventListener("click",function(){
      document.querySelectorAll(".tab").forEach(function(x){x.classList.remove("active");});
      b.classList.add("active");
      state.view=b.dataset.view;
      ["overview","orders","accounts","add"].forEach(function(v){
        $("view-"+v).classList.toggle("hidden",v!==state.view);
      });
      render();
    });
  });
  document.querySelectorAll(".pills .pill").forEach(function(b){
    b.addEventListener("click",function(){
      document.querySelectorAll(".pills .pill").forEach(function(x){x.classList.remove("active");});
      b.classList.add("active");
      state.scope=b.dataset.scope;
      renderOverview();
    });
  });
  $("ordSearch").addEventListener("input",renderOrders);
  initForm();
  refresh();
  var sync=setInterval(refresh,5*60*1000);
  document.addEventListener("visibilitychange",function(){ if(!document.hidden) refresh(); });
  window.__dmtracker={refresh:refresh,state:state,sync:sync};
});
})();
