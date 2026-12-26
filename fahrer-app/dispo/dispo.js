'use strict';
const $=id=>document.getElementById(id), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const API=(window.TAXI_APP_CONFIG&&window.TAXI_APP_CONFIG.API_URL)||'';
const ROSTER=[['Serhat','Admin / Dispo',1],['Ilker','Wagen 1',0],['Faiz','Wagen 2',0],['Monika','Wagen 3',0],['Anna','Wagen 4',0],['Robert','Wagen 5',0],['Rifat','Wagen 5',0],['Ala','Wagen 6',0],['Necati Akbas','Wagen 7',0],['Georg','Wagen 8',0],['Mohammed','Wagen 9 · KTS/RE',0]].map((d,i)=>({id:i+1,name:d[0],vehicle:d[1],isAdmin:d[2],active:1,color:['#f2b705','#2563eb','#db2777','#7c3aed','#059669','#0891b2','#ea580c','#65a30d','#111827','#b42318','#0f766e'][i]}));
let pin=sessionStorage.getItem('dispo-pin')||'', token=sessionStorage.getItem('dispo-token')||'', mode='', view='dashboard', data=null, raw=null, error='', notice='', lastSync=0, mapHandle=null, traffic=[], calOffset=0, aiLog=[{from:'ai',text:'Bereit. Beispiel: „Auftrag Ilker 14:30 Meckenheim nach Bonn Dialyse“ oder „Wer ist im Dienst?“'}];
async function post(payload){const r=await fetch(API,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(payload),cache:'no-store',redirect:'follow'});const t=await r.text();try{return JSON.parse(t)}catch(e){throw new Error('Backend-Antwort nicht lesbar.')}}
function arr(x){return Array.isArray(x)?x:[]}
function pick(o,keys){for(const k of keys)if(o&&arr(o[k]).length)return o[k];return []}
function deepArrays(o,out={},seen=new Set()){if(!o||typeof o!=='object'||seen.has(o))return out;seen.add(o);for(const[k,v]of Object.entries(o)){if(Array.isArray(v)){(out[k.toLowerCase()]??=[]).push(...v)}else if(v&&typeof v==='object')deepArrays(v,out,seen)}return out}
function normLegacy(r){
 const a=deepArrays(r), drivers=ROSTER.map(d=>({...d}));
 const shifts=pick(a,['schichten','shifts','events']).map((x,i)=>({id:x.id||i,driverId:Number(x.driverId||x.fahrerId|| (drivers.find(d=>d.name===(x.fahrer||x.name||x.driverName))||{}).id||0),driverName:x.fahrer||x.name||x.driverName,type:String(x.aktion||x.type||'').toLowerCase().includes('ende')?'end':String(x.aktion||x.type||'').toLowerCase().includes('pause')?'pause':'start',at:Date.parse(x.zeit||x.at||x.createdAt||x.datum)||Number(x.at)||Date.now()}));
 const orders=pick(a,['fahrten','auftraege','aufträge','orders']).map((x,i)=>({id:x.id||i,driverId:x.driverId||null,driverName:x.fahrer||x.driverName||'',title:x.titel||x.title||((x.von||x.fromPlace||'')+' → '+(x.nach||x.toPlace||'')),details:x.notiz||x.details||'',pickupAt:x.zeit||x.pickupAt||x.datum||null,fromPlace:x.von||x.fromPlace,toPlace:x.nach||x.toPlace,status:x.status||'offen',createdAt:Date.parse(x.zeit||x.createdAt)||Date.now()}));
 const messages=pick(a,['chat','nachrichten','messages']).map((x,i)=>({id:x.id||i,driverName:x.fahrer||x.name||x.sender||x.driverName||'Fahrer',text:x.text||x.nachricht||x.code||'',kind:x.typ||x.kind||'text',createdAt:Date.parse(x.zeit||x.createdAt)||Date.now(),direction:x.gruppe||x.group?'gruppe':'an_dispo'}));
 const locations=pick(a,['live','standorte','locations','positionen']).filter(x=>isFinite(Number(x.lat))&&isFinite(Number(x.lng??x.long))).map(x=>({driverId:Number(x.driverId||(drivers.find(d=>d.name===(x.fahrer||x.name))||{}).id||0),lat:Number(x.lat),lng:Number(x.lng??x.long),speed:x.speed??null,updatedAt:Date.parse(x.zeit||x.updatedAt)||Date.now()}));
 return {me:drivers[0],drivers,events:shifts,orders,messages,locations,vacations:pick(a,['urlaub','vacations']),vehicles:pick(a,['fahrzeuge','vehicles']),blitzer:pick(a,['blitzer']),version:r.version||'Legacy'};
}
async function login(p){
 // Full API first via bootstrap driver list, then legacy Admin/Serhat.
 try{const b=await post({action:'bootstrap',args:{}});if(b&&b.result&&arr(b.result.drivers).length){const admin=b.result.drivers.find(d=>d.isAdmin)||b.result.drivers[0];const r=await post({action:'login',args:{driverId:admin.id,pin:p}});if(r.result&&r.result.ok&&r.result.token){token=r.result.token;mode='full';sessionStorage.setItem('dispo-token',token);return true}throw new Error((r.result&&r.result.error)||'PIN falsch.')}}catch(e){if(mode==='full')throw e}
 for(const name of ['Admin','Serhat']){const r=await post({action:'login',name,pin:p});if(r.ok){mode='legacy';raw=r;return true}}
 throw new Error('PIN falsch oder Backend nicht erreichbar.');
}
async function load(){
 if(!pin)return renderLogin();
 try{
  if(!mode)await login(pin);
  if(mode==='full'){const r=await post({action:'state',args:{token}});if(!r.ok||!r.result)throw new Error(r.error||'State fehlt');data=r.result;data.vehicles=data.vehicles||[];data.blitzer=data.blitzer||[]}
  else{let r=await post({action:'live',name:'Admin',pin});if(!r.ok)r=await post({action:'live',name:'Serhat',pin});raw=r;data=normLegacy(r)}
  lastSync=Date.now();error='';render();loadTraffic();
 }catch(e){error=e.message;pin='';sessionStorage.removeItem('dispo-pin');renderLogin()}
}
function status(id){const ev=data.events.filter(e=>Number(e.driverId)===Number(id)).sort((a,b)=>a.at-b.at);const last=ev[ev.length-1];if(!last||last.type==='end')return['off','Nicht im Dienst'];if(last.type==='pause')return['pause','Pause'];return['work','Im Dienst']}
function fmt(t){const d=new Date(t);return isNaN(d)?'–':d.toLocaleString('de-DE',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Berlin'})}
function driverName(id){const d=data.drivers.find(x=>Number(x.id)===Number(id));return d?d.name:'Offen'}
function renderLogin(){$('app').innerHTML=`<main class="login"><div><h1>🚕 Dispo Dashboard</h1><p>Next Generation · Live-Karte · Fahrer · Aufträge · Kalender · AI-Kommunikation</p><div class="box"><h2>Admin-Anmeldung</h2><p>Nur Serhat / Dispo. Gleicher Linkbereich wie die Fahrer-App.</p><input id="pin" class="pin" type="password" inputmode="numeric" autocomplete="current-password" placeholder="PIN" onkeydown="if(event.key==='Enter')doLogin()"><p class="err">${esc(error)}</p><button class="primary" onclick="doLogin()">Dashboard öffnen</button><p><a href="../">← Fahrer-App</a> · <a href="../../">TaxiPro Zentrale</a></p></div></div></main>`;setTimeout(()=>$('pin')&&$('pin').focus(),50)}
window.doLogin=async()=>{pin=$('pin').value.trim();sessionStorage.setItem('dispo-pin',pin);error='';$('app').innerHTML='<main class="login"><h1>🚕 Dispo Dashboard</h1><p>Live-Daten werden geladen …</p></main>';await load()};
window.logout=()=>{pin='';token='';mode='';data=null;sessionStorage.removeItem('dispo-pin');sessionStorage.removeItem('dispo-token');renderLogin()};
window.go=v=>{view=v;render()};
function kpis(){const work=data.drivers.filter(d=>!d.isAdmin&&status(d.id)[0]==='work').length,pause=data.drivers.filter(d=>status(d.id)[0]==='pause').length,open=data.orders.filter(o=>!['erledigt','gelöscht','loeschen'].includes(String(o.status).toLowerCase())).length;return`<section class="kpis">
<div class="kpi"><b>${work}</b><span>🟢 Im Dienst</span></div><div class="kpi"><b>${pause}</b><span>⏸ Pause</span></div><div class="kpi"><b>${data.locations.length}</b><span>📍 Live-Standorte</span></div><div class="kpi"><b>${open}</b><span>🚕 Offene Aufträge</span></div><div class="kpi"><b>${traffic.length}</b><span>🚦 Verkehrsmeldungen</span></div></section>`}
function driverRows(){return data.drivers.filter(d=>d.active!==0).map(d=>{const s=status(d.id),l=data.locations.find(x=>Number(x.driverId)===Number(d.id));return`<div class="row"><span class="avatar" style="background:${esc(d.color||'#f2b705')}">🚕</span><span class="grow"><b>${esc(d.name)}</b><br><span class="muted small">${esc(d.vehicle||'')} ${l?'· 📍 live'+(l.speed!=null?' · '+Math.round(l.speed*3.6)+' km/h':''):''}</span></span><span class="pill ${s[0]}">${s[1]}</span></div>`}).join('')}
function orderRows(limit=30){const list=[...data.orders].sort((a,b)=>new Date(b.pickupAt||b.createdAt)-new Date(a.pickupAt||a.createdAt)).slice(0,limit);return list.length?`<table><tr><th>Zeit</th><th>Auftrag</th><th>Fahrer</th><th>Status</th></tr>${list.map(o=>`<tr><td>${fmt(o.pickupAt||o.createdAt)}</td><td><b>${esc(o.title||'Auftrag')}</b><br><span class="muted small">${esc(o.fromPlace||'')} ${o.toPlace?'→ '+esc(o.toPlace):''} ${esc(o.details||'')}</span></td><td>${esc(o.driverName||driverName(o.driverId))}</td><td><span class="pill open">${esc(o.status||'offen')}</span></td></tr>`).join('')}</table>`:'<p class="muted">Keine Aufträge im Backend. Neuen Auftrag rechts anlegen oder per AI-Befehl senden.</p>'}
function orderForm(){return`<section class="panel"><h2>➕ Neuer Auftrag</h2><form class="form" onsubmit="return createOrder(event)">
<label>Fahrer<select id="oDriver"><option value="">Offen / alle</option>${data.drivers.filter(d=>!d.isAdmin).map(d=>`<option value="${d.id}">${esc(d.name)} · ${esc(d.vehicle||'')}</option>`).join('')}</select></label>
<label>Abholzeit<input id="oTime" type="datetime-local"></label>
<label class="full">Titel / Kunde<input id="oTitle" required placeholder="z. B. Müller Dialyse"></label>
<label>Abholung<input id="oFrom" placeholder="Adresse, Ort"></label><label>Ziel<input id="oTo" placeholder="Adresse, Ort"></label>
<label class="full">Details<textarea id="oDetails" rows="2" placeholder="KTS BF/NB, RE, Gepäck, Hinweis …"></textarea></label>
<button class="btn yellow full">Auftrag an Fahrer senden</button></form></section>`}
window.createOrder=async e=>{e.preventDefault();await sendOrder({driverId:$('oDriver').value?Number($('oDriver').value):null,pickupAt:$('oTime').value||null,title:$('oTitle').value,fromPlace:$('oFrom').value,toPlace:$('oTo').value,details:$('oDetails').value});return false};
async function sendOrder(o){
 try{
  if(mode==='full'){const r=await post({action:'orderCreate',args:{token,...o,requestId:'req_'+Date.now()}});if(!r.ok)throw new Error(r.error||'Auftrag fehlgeschlagen')}
  else{const d=data.drivers.find(x=>x.id===o.driverId);const r=await post({action:'fahrt',name:'Admin',pin,fahrer:d?d.name:'',von:o.fromPlace,nach:o.toPlace,notiz:[o.title,o.details,o.pickupAt].filter(Boolean).join(' · '),zahlungsart:'Rechnung'});if(r&&r.ok===false)throw new Error(r.error||'Auftrag fehlgeschlagen')}
  notice='✅ Auftrag gesendet: '+o.title;await load();
 }catch(err){notice='⚠️ '+err.message;render()}
}
function calendar(){const base=new Date();base.setMonth(base.getMonth()+calOffset,1);const y=base.getFullYear(),m=base.getMonth(),days=new Date(y,m+1,0).getDate(),first=(new Date(y,m,1).getDay()+6)%7;let cells='';for(let i=0;i<first;i++)cells+='<div></div>';
 for(let d=1;d<=days;d++){const key=y+'-'+String(m+1).padStart(2,'0')+'-'+String(d).padStart(2,'0');const os=data.orders.filter(o=>String(o.pickupAt||'').slice(0,10)===key);const vs=arr(data.vacations).filter(v=>key>=String(v.fromDay).slice(0,10)&&key<=String(v.toDay).slice(0,10));cells+=`<div class="${key===new Date().toLocaleDateString('en-CA')?'today':''}"><b>${d}</b>${os.slice(0,3).map(o=>`<span>${esc(o.title||'Auftrag')}</span>`).join('')}${vs.slice(0,2).map(v=>`<span class="vac">${esc(v.driverName||driverName(v.driverId))} ${esc(v.kind||'Urlaub')}</span>`).join('')}</div>`}
 return`<section class="panel"><div class="row"><h2 class="grow">📅 Kalender · ${base.toLocaleDateString('de-DE',{month:'long',year:'numeric'})}</h2><button class="btn" onclick="calOffset--;render()">‹</button><button class="btn" onclick="calOffset=0;render()">Heute</button><button class="btn" onclick="calOffset++;render()">›</button></div><div class="cal">${cells}</div><p class="muted">Aufträge und Urlaub/Ferien aus dem gemeinsamen Backend. Google-Kalender-Fahrten bleiben in der TaxiPro Zentrale.</p></section>`}
function aiPanel(){return`<section class="panel"><h2>🤖 AI Dispo-Assistent · Live-Kommunikation</h2>
<div>${aiLog.slice(-8).map(m=>`<div class="msg"><b>${m.from==='ai'?'🤖 Assistent':'🧑 Serhat'}:</b> ${esc(m.text)}</div>`).join('')}</div>
<form class="form" onsubmit="return aiSend(event)"><label class="full">Befehl oder Nachricht<input id="aiText" placeholder="Auftrag Ilker 14:30 Meckenheim nach Bonn … / Wer ist im Dienst? / Gruppe: Alle bitte melden"></label>
<button class="btn yellow">Senden / Ausführen</button><button type="button" class="btn" onclick="voice()">🎙 Sprache</button></form>
<p class="muted small">Live-Chat an Fahrer/Gruppe über das Backend. Befehle werden vor dem Senden geprüft; nichts wird erfunden.</p></section>
<section class="panel"><h2>💬 Letzte Nachrichten</h2>${data.messages.length?[...data.messages].slice(-12).reverse().map(m=>`<div class="msg"><b>${esc(m.driverName||driverName(m.driverId))}</b> <span class="muted small">${fmt(m.createdAt)}</span><br>${esc(m.text||m.kind||'')}</div>`).join(''):'<p class="muted">Noch keine Nachrichten im Backend.</p>'}</section>`}
window.aiSend=async e=>{e.preventDefault();const text=$('aiText').value.trim();if(!text)return false;aiLog.push({from:'me',text});
 const low=text.toLowerCase();
 if(low.includes('wer ist im dienst')||low.includes('wer arbeitet')){const w=data.drivers.filter(d=>status(d.id)[0]==='work').map(d=>d.name);aiLog.push({from:'ai',text:w.length?'Im Dienst: '+w.join(', '):'Gerade ist kein Fahrer als im Dienst gemeldet.'});render();return false}
 if(low.startsWith('gruppe:')){await sendChat(text.slice(7).trim(),true);aiLog.push({from:'ai',text:'Gruppennachricht gesendet.'});return false}
 if(low.startsWith('auftrag')){const d=data.drivers.find(x=>!x.isAdmin&&low.includes(x.name.toLowerCase().split(' ')[0]));const time=(text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/)||[])[0];const route=text.split(/\bnach\b/i);await sendOrder({driverId:d?d.id:null,pickupAt:time?new Date().toISOString().slice(0,10)+'T'+time:null,title:text.replace(/^auftrag\s*/i,''),fromPlace:'',toPlace:route[1]?route[1].trim():'',details:'Per AI Dispo-Assistent'});aiLog.push({from:'ai',text:'Auftrag angelegt'+(d?' für '+d.name:' (offen)')+(time?' um '+time:'')+'.'});return false}
 aiLog.push({from:'ai',text:'Verstanden. Für einen Auftrag bitte mit „Auftrag …“ beginnen, für Gruppe mit „Gruppe: …“.'});render();return false};
async function sendChat(text,group){try{if(mode==='full'){const r=await post({action:'messageSend',args:{token,group,text,requestId:'req_'+Date.now()}});if(!r.ok)throw new Error(r.error)}else{const r=await post({action:'chat',name:'Admin',pin,text,gruppe:group?'Alle':'Zentrale'});if(r&&r.ok===false)throw new Error(r.error)}notice='✅ Nachricht gesendet.';await load()}catch(e){notice='⚠️ '+e.message;render()}}
window.voice=()=>{const SR=window.SpeechRecognition||window.webkitSpeechRecognition;if(!SR){notice='🎙 Sprache auf diesem Gerät nicht verfügbar. Bitte tippen.';render();return}const r=new SR();r.lang='de-DE';r.onresult=e=>{$('aiText').value=e.results[0][0].transcript};r.start()};
async function loadTraffic(){try{const roads=['A61','A565','A59','A555','A560','A562'];const jobs=[];for(const road of roads)for(const svc of['warning','roadworks','closure'])jobs.push(fetch('https://verkehr.autobahn.de/o/autobahn/'+road+'/services/'+svc).then(r=>r.json()).then(d=>arr(d[svc]).map(x=>({road,svc,title:x.title,lat:Number(x.coordinate&&x.coordinate.lat),lng:Number(x.coordinate&&x.coordinate.long),geometry:x.geometry}))).catch(()=>[]));traffic=(await Promise.all(jobs)).flat().filter(x=>isFinite(x.lat)&&Math.hypot(x.lat-50.627,x.lng-7.022)<1.2);if(view==='dashboard'||view==='karte')render()}catch(e){}}
function initMap(){const el=$('map');if(!el||!window.MapHelpers)return;const places=data.locations.map(l=>({label:driverName(l.driverId),lat:l.lat,lng:l.lng,driverId:l.driverId}));
 const lines={type:'FeatureCollection',features:traffic.filter(x=>x.geometry&&x.geometry.type==='LineString').map(x=>({type:'Feature',geometry:x.geometry,properties:{kind:x.svc,title:x.title}}))};
 const points={type:'FeatureCollection',features:traffic.map(x=>({type:'Feature',geometry:{type:'Point',coordinates:[x.lng,x.lat]},properties:{kind:x.svc,title:x.title}}))};
 const color=['match',['get','kind'],'warning','#d92d20','roadworks','#f79009','closure','#111827','#d92d20'];
 try{if(mapHandle&&mapHandle.destroy)mapHandle.destroy();mapHandle=MapHelpers.mountMap(el,{places,center:places[0]||{lat:50.627,lng:7.022},zoom:11,baseStyle:'light',overlays:[{id:'traffic',data:lines,layers:[{id:'tl',type:'line',source:'traffic',paint:{'line-color':color,'line-width':5,'line-opacity':.9}}]},{id:'tp',data:points,layers:[{id:'tpt',type:'circle',source:'tp',paint:{'circle-color':color,'circle-radius':6,'circle-stroke-color':'#fff','circle-stroke-width':2}}]}],marker:p=>`<div style="background:#f2b705;border:2px solid #111827;border-radius:999px;padding:4px 8px;font-weight:800">🚕 ${esc(p.label)}</div>`,tooltip:f=>f.properties.title||'Verkehr'},()=>{el.innerHTML='<p style="padding:20px">Karte lädt nicht. Fahrerliste und Meldungen bleiben verfügbar.</p>'})}catch(e){el.innerHTML='<p style="padding:20px">Karte nicht verfügbar.</p>'}}
function mapPanel(){return`<section class="panel"><h2>🗺 Live-Karte · Fahrer · Verkehr · Stau · Baustellen</h2><div id="map"></div><p class="map-note">🔴 Stau/Warnung · 🟠 Baustelle · ⚫ Sperrung · 🚕 Fahrer nur während Schicht. Quelle: Autobahn GmbH des Bundes.</p>
${traffic.slice(0,8).map(x=>`<div class="row"><span>${x.svc==='warning'?'🔴':x.svc==='roadworks'?'🚧':'⛔'}</span><span class="grow"><b>${esc(x.road)}</b> ${esc(x.title||'')}</span></div>`).join('')||'<p class="muted">Verkehr wird geladen …</p>'}</section>`}
function render(){
 if(!data)return renderLogin();
 const titles={dashboard:'📊 Dispo Dashboard',karte:'🗺 Live-Karte',fahrer:'👨‍✈️ Fahrer',auftraege:'🚕 Aufträge',kalender:'📅 Kalender',ai:'🤖 AI & Live-Kommunikation'};
 let body='';
 if(view==='dashboard')body=kpis()+`<div class="grid"><div>${mapPanel()}<section class="panel"><h2>🚕 Aufträge</h2>${orderRows(12)}</section></div><div><section class="panel"><h2>👨‍✈️ Fahrer live</h2>${driverRows()}</section>${aiPanel()}</div></div>`;
 else if(view==='karte')body=`<div class="grid"><div>${mapPanel()}</div><section class="panel"><h2>👨‍✈️ Fahrerliste</h2>${driverRows()}</section></div>`;
 else if(view==='fahrer')body=`<section class="panel"><h2>👨‍✈️ Alle Fahrer</h2>${driverRows()}</section>`;
 else if(view==='auftraege')body=`<div class="grid"><section class="panel"><h2>🚕 Aufträge</h2>${orderRows(80)}</section><div>${orderForm()}</div></div>`;
 else if(view==='kalender')body=calendar()+`<section class="panel"><h2>🚕 Kommende Aufträge</h2>${orderRows(30)}</section>`;
 else if(view==='ai')body=`<div class="grid"><div>${aiPanel()}</div><div>${orderForm()}</div></div>`;
 $('app').innerHTML=`<div class="shell"><aside class="side"><div class="brand">🚕 Taxi-Zentrum<small>Dispo Dashboard</small></div>
 ${Object.entries(titles).map(([k,v])=>`<button class="nav ${view===k?'on':''}" onclick="go('${k}')">${v}</button>`).join('')}
 <span class="sp"></span><a href="../">📱 Fahrer-App</a><a href="../../">🏢 TaxiPro Zentrale</a><button class="nav" onclick="logout()">Abmelden</button><div class="sync">Sync ${lastSync?fmt(lastSync):'–'} · ${esc(mode)} · v1.9.0</div></aside>
 <main><div class="top"><div><h1>${titles[view]}</h1><p>Groß für PC & iPad · Live alle 15 Sekunden · gleicher Linkbereich</p></div><span class="sp"></span><button class="btn" onclick="load()">↻ Aktualisieren</button><button class="btn yellow" onclick="go('auftraege')">＋ Auftrag</button></div>
 ${notice?`<div class="notice">${esc(notice)}</div>`:''}${body}</main></div>`;
 if(view==='dashboard'||view==='karte')setTimeout(initMap,30);
}
setInterval(()=>{if(pin&&data&&!document.hidden)load()},15000);
load();
