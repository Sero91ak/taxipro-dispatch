'use strict';
const $=id=>document.getElementById(id), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const API=(window.TAXI_APP_CONFIG&&window.TAXI_APP_CONFIG.API_URL)||'';
const ROSTER=[['Serhat','Admin / Dispo',1],['Ilker','Wagen 1',0],['Faiz','Wagen 2',0],['Monika','Wagen 3',0],['Anna','Wagen 4',0],['Robert','Wagen 5',0],['Rifat','Wagen 5',0],['Ala','Wagen 6',0],['Necati Akbas','Wagen 7',0],['Georg','Wagen 8',0],['Mohammed','Wagen 9 · KTS/RE',0]].map((d,i)=>({id:i+1,name:d[0],vehicle:d[1],isAdmin:d[2],active:1,color:['#f2b705','#2563eb','#db2777','#7c3aed','#059669','#0891b2','#ea580c','#65a30d','#111827','#b42318','#0f766e'][i]}));
let overview=null, query='', chatTarget='gruppe', trafficAt=0, pendingAiOrder=null, calendarTrips=[], calendarError='', trackData=null, selectedDriver=null, map3d=true, mapFollow=true, mapZoom=12, trackFrom=new Date().toLocaleDateString('en-CA',{timeZone:'Europe/Berlin'}), trackTo=trackFrom, trackDriver='';
let pin=sessionStorage.getItem('dispo-pin')||'', token=sessionStorage.getItem('dispo-token')||'', mode='', view='dashboard', data=null, raw=null, error='', notice='', lastSync=0, mapHandle=null, traffic=[], calOffset=0, aiLog=[{from:'ai',text:'Bereit. Beispiel: „Auftrag Ilker 14:30 Meckenheim nach Bonn Dialyse“ oder „Wer ist im Dienst?“'}];
async function post(payload){let lastErr=null;for(let attempt=0;attempt<2;attempt++){try{const ctrl=new AbortController();const timer=setTimeout(()=>ctrl.abort(),25000);let r;try{r=await fetch(API,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(payload),cache:'no-store',redirect:'follow',signal:ctrl.signal})}finally{clearTimeout(timer)}const t=await r.text();try{return JSON.parse(t)}catch(e){throw new Error('Backend-Antwort nicht lesbar. Bitte erneut versuchen.')}}catch(e){lastErr=e;if(attempt===0)await new Promise(res=>setTimeout(res,800))}}throw new Error(lastErr&&lastErr.name==='AbortError'?'Server antwortet langsam. Bitte erneut auf „Dashboard öffnen“ tippen.':'Verbindung zum Server nicht möglich. Internet prüfen und erneut versuchen.')}
function arr(x){return Array.isArray(x)?x:[]}
function pick(o,keys){for(const k of keys)if(o&&arr(o[k]).length)return o[k];return []}
function deepArrays(o,out={},seen=new Set()){if(!o||typeof o!=='object'||seen.has(o))return out;seen.add(o);for(const[k,v]of Object.entries(o)){if(Array.isArray(v)){(out[k.toLowerCase()]??=[]).push(...v)}else if(v&&typeof v==='object')deepArrays(v,out,seen)}return out}
function normLegacy(r){
 const a=deepArrays(r), drivers=ROSTER.map(d=>({...d}));
 const parseT=v=>{if(typeof v==='number')return v;const m=String(v||'').match(/^(\d{2})\.(\d{2})\.(\d{4})[ ,]+(\d{1,2}):(\d{2})/);if(m)return new Date(+m[3],+m[2]-1,+m[1],+m[4],+m[5]).getTime();return Date.parse(v)||Date.now()};
 const shifts=pick(a,['schichten','shifts','events']).map((x,i)=>{const t=String(x.aktion||x.type||'').toLowerCase();return{id:x.id||i,driverId:Number(x.driverId||x.fahrerId|| (drivers.find(d=>d.name===(x.fahrer||x.name||x.driverName))||{}).id||0),driverName:x.fahrer||x.name||x.driverName,type:t.includes('ende')?'end':(t.includes('weiter')||t.includes('resume')||t.includes('pause beendet'))?'resume':t.includes('pause')?'pause':'start',at:parseT(x.zeit||x.at||x.createdAt||x.datum)}});
 const orders=pick(a,['fahrten','auftraege','aufträge','orders']).map((x,i)=>({id:x.id||i,driverId:x.driverId||null,driverName:x.fahrer||x.driverName||'',title:x.titel||x.title||((x.von||x.fromPlace||'')+' → '+(x.nach||x.toPlace||'')),details:x.notiz||x.details||'',pickupAt:x.zeit||x.pickupAt||x.datum||null,fromPlace:x.von||x.fromPlace,toPlace:x.nach||x.toPlace,status:x.status||'offen',createdAt:Date.parse(x.zeit||x.createdAt)||Date.now()}));
 const messages=pick(a,['chat','nachrichten','messages']).map((x,i)=>({id:x.id||i,driverName:x.fahrer||x.name||x.sender||x.driverName||'Fahrer',text:x.text||x.nachricht||x.code||'',kind:x.typ||x.kind||'text',createdAt:Date.parse(x.zeit||x.createdAt)||Date.now(),direction:x.gruppe||x.group?'gruppe':'an_dispo'}));
 const locations=pick(a,['live','standorte','locations','positionen']).filter(x=>isFinite(Number(x.lat))&&isFinite(Number(x.lng??x.long))).map(x=>({driverId:Number(x.driverId||(drivers.find(d=>d.name===(x.fahrer||x.name))||{}).id||0),lat:Number(x.lat),lng:Number(x.lng??x.long),speed:x.speed??null,updatedAt:Date.parse(x.zeit||x.updatedAt)||Date.now()}));
 return {me:drivers[0],drivers,events:shifts,orders,messages,locations,vacations:pick(a,['urlaub','vacations']),vehicles:pick(a,['fahrzeuge','vehicles']),blitzer:pick(a,['blitzer']),version:r.version||'Legacy'};
}
async function login(p){
 // Full-API zuerst. Legacy-Versuche gegen das neue Backend zählten sonst als Fehlversuche
 // und konnten Serhat aussperren, obwohl die PIN richtig war.
 try{const b=await post({action:'bootstrap',args:{}});
  if(b&&b.result&&arr(b.result.drivers).length){
   const admin=b.result.drivers.find(d=>d.isAdmin)||b.result.drivers[0];
   const r=await post({action:'login',args:{driverId:admin.id,pin:p}});
   if(r.result&&r.result.ok&&r.result.token){token=r.result.token;mode='full';sessionStorage.setItem('dispo-token',token);sessionStorage.setItem('dispo-mode','full');return true}
   throw new Error((r.result&&r.result.error)||'PIN falsch.');
  }
 }catch(e){if(/PIN|gesperrt|Fehlversuche/i.test(e.message))throw e}
 let legacyError='';
 for(const name of ['Admin','Serhat']){
  try{const r=await post({action:'login',name,pin:p});
   if(r&&r.ok){mode='legacy';raw=r;sessionStorage.setItem('dispo-mode','legacy');return true}
   if(r&&r.error){legacyError=String(r.error);if(/pin|passwort/i.test(legacyError))break}
  }catch(e){legacyError=e.message}
 }
 throw new Error(legacyError||'PIN falsch. Bitte Admin-PIN prüfen.');
}
async function load(){
 if(!pin)return renderLogin();
 const wasLoggedIn=!!data;
 try{
  if(!mode)await login(pin);
  if(mode==='full'){const r=await post({action:'state',args:{token}});if(!r.ok||!r.result)throw new Error(r.error||'State fehlt');data=r.result;data.vehicles=data.vehicles||[];data.blitzer=data.blitzer||[];try{const ov=await post({action:'dispoOverview',args:{token}});overview=(ov&&ov.result&&ov.result.ok)?ov.result:null}catch(e){overview=null}try{const ct=await post({action:'calendarTrips',args:{token}});calendarTrips=arr(ct&&ct.result&&ct.result.trips);calendarError=ct&&ct.result&&ct.result.ok?'':((ct&&ct.error)||'Kalender Backend 3.0 nötig')}catch(e){calendarError=e.message}try{const tr=await post({action:'trackControl',args:{token,from:trackFrom,to:trackTo,driverId:trackDriver?Number(trackDriver):null}});trackData=(tr&&tr.result&&tr.result.ok)?tr.result:null}catch(e){trackData=null}}
  else if(raw&&raw.live){data=normLegacy(raw);overview=null;raw=null}
  else{let r=await post({action:'live',name:'Admin',pin});if(!r.ok)r=await post({action:'live',name:'Serhat',pin});if(!r.ok)throw new Error(r.error||'Live-Daten nicht erreichbar.');raw=null;data=normLegacy(r);overview=null}
  lastSync=Date.now();error='';render();loadTraffic();
 }catch(e){
  // Nur echte PIN-Fehler beim ersten Login führen zurück zur Anmeldung.
  // Refresh-/Render-Fehler werfen Serhat NICHT raus.
  if(wasLoggedIn&&data){notice='⚠️ Aktualisierung fehlgeschlagen: '+e.message+' Letzter Stand bleibt sichtbar.';try{render()}catch(_){}return}
  error=e.message;pin='';mode='';sessionStorage.removeItem('dispo-pin');sessionStorage.removeItem('dispo-mode');renderLogin()
 }
}
function status(id){const ev=data.events.filter(e=>Number(e.driverId)===Number(id)).sort((a,b)=>a.at-b.at);const last=ev[ev.length-1];if(!last||last.type==='end')return['off','Nicht im Dienst'];if(last.type==='pause')return['pause','Pause'];return['work','Im Dienst']}
function fmt(t){const d=new Date(t);return isNaN(d)?'–':d.toLocaleString('de-DE',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Berlin'})}
function driverName(id){const d=data.drivers.find(x=>Number(x.id)===Number(id));return d?d.name:'Offen'}
function renderLogin(){$('app').innerHTML=`<main class="login"><div><h1>🚕 Dispo Dashboard</h1><p>Next Generation · Live-Karte · Fahrer · Aufträge · Kalender · AI-Kommunikation</p><div class="box"><h2>Admin-Anmeldung</h2><p>Nur Serhat / Dispo. Gleicher Linkbereich wie die Fahrer-App.</p><input id="pin" class="pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" autocomplete="off" autocapitalize="off" placeholder="Admin-PIN" onkeydown="if(event.key==='Enter')doLogin()"><p class="err">${esc(error)}</p><button class="primary" onclick="doLogin()">Dashboard öffnen</button><p><a href="../">← Fahrer-App</a> · <a href="../../">TaxiPro Zentrale</a></p></div></div></main>`;setTimeout(()=>$('pin')&&$('pin').focus(),50)}
window.doLogin=async()=>{pin=$('pin').value.trim();sessionStorage.setItem('dispo-pin',pin);error='';$('app').innerHTML='<main class="login"><h1>🚕 Dispo Dashboard</h1><p>Live-Daten werden geladen …</p></main>';await load()};
window.logout=async()=>{if(mode==='full'&&token){try{await post({action:'logout',args:{token}})}catch(e){}}pin='';token='';mode='';data=null;sessionStorage.removeItem('dispo-pin');sessionStorage.removeItem('dispo-token');sessionStorage.removeItem('dispo-mode');renderLogin()};
window.go=v=>{view=v;render()};
function freshLoc(){const now=Date.now();return data.locations.filter(l=>!l.updatedAt||now-l.updatedAt<5*60*1000)}
function kpis(){const work=data.drivers.filter(d=>!d.isAdmin&&status(d.id)[0]==='work').length,pause=data.drivers.filter(d=>status(d.id)[0]==='pause').length,open=data.orders.filter(o=>!['erledigt','gelöscht','loeschen','abgesagt'].includes(String(o.status).toLowerCase())).length;return`<section class="kpis">
<div class="kpi"><b>${work}</b><span>🟢 Im Dienst</span></div><div class="kpi"><b>${pause}</b><span>⏸ Pause</span></div><div class="kpi"><b>${freshLoc().length}</b><span>📍 Live-Standorte</span></div><div class="kpi"><b>${open}</b><span>🚕 Offene Aufträge</span></div><div class="kpi"><b>${traffic.length}</b><span>🚦 Verkehrsmeldungen</span></div></section>`}
function driverRows(){return data.drivers.filter(d=>d.active!==0).map(d=>{const s=status(d.id),l=freshLoc().find(x=>Number(x.driverId)===Number(d.id));return`<div class="row clickable" onclick="selectDriver(${d.id})"><span class="avatar" style="background:${esc(d.color||'#f2b705')}">🚕</span><span class="grow"><b>${esc(d.name)}</b><br><span class="muted small">${esc(d.vehicle||'')} ${l?'· 📍 live'+(l.speed!=null?' · '+Math.round(l.speed*3.6)+' km/h':''):''}</span></span><span class="pill ${s[0]}">${s[1]}</span></div>`}).join('')}
function orderRows(limit=30){const list=[...data.orders].sort((a,b)=>new Date(b.pickupAt||b.createdAt)-new Date(a.pickupAt||a.createdAt)).slice(0,limit);return list.length?`<table><tr><th>Zeit</th><th>Auftrag</th><th>Fahrer</th><th>Status</th></tr>${list.map(o=>`<tr><td>${fmt(o.pickupAt||o.createdAt)}</td><td><b>${esc(o.title||'Auftrag')}</b><br><span class="muted small">${esc(o.fromPlace||'')} ${o.toPlace?'→ '+esc(o.toPlace):''} ${esc(o.details||'')}</span></td><td>${esc(o.driverName||driverName(o.driverId))}</td><td><span class="pill open">${esc(o.status||'offen')}</span>${!['erledigt','abgesagt'].includes(String(o.status).toLowerCase())?` <button class="btn" onclick="orderStatusDispo(${o.id},'erledigt')">Erledigt</button> <button class="btn" onclick="orderStatusDispo(${o.id},'abgesagt')">Absagen</button>`:''}</td></tr>`).join('')}</table>`:'<p class="muted">Keine Aufträge im Backend. Neuen Auftrag rechts anlegen oder per AI-Befehl senden.</p>'}
function orderForm(){return`<section class="panel"><h2>➕ Neuer Auftrag</h2><form class="form" onsubmit="return createOrder(event)">
<label>Fahrer<select id="oDriver"><option value="">Offen / alle</option>${data.drivers.filter(d=>!d.isAdmin).map(d=>`<option value="${d.id}">${esc(d.name)} · ${esc(d.vehicle||'')}</option>`).join('')}</select></label>
<label>Abholzeit<input id="oTime" type="datetime-local"></label><label>Fahrtart<select id="oType"><option>PRÜFEN</option><option>Barfahrt</option><option>KTS BF</option><option>KTS NB</option><option>RE</option><option>FP</option><option>Privat</option></select></label>
<label class="full">Titel / Kunde<input id="oTitle" required placeholder="z. B. Müller Dialyse"></label>
<label>Abholung<input id="oFrom" placeholder="Adresse, Ort"></label><label>Ziel<input id="oTo" placeholder="Adresse, Ort"></label>
<label class="full">Details<textarea id="oDetails" rows="2" placeholder="KTS BF/NB, RE, Gepäck, Hinweis …"></textarea></label>
<button class="btn yellow full">Auftrag an Fahrer senden</button></form></section>`}
window.createOrder=async e=>{e.preventDefault();await sendOrder({driverId:$('oDriver').value?Number($('oDriver').value):null,pickupAt:$('oTime').value||null,title:$('oTitle').value,type:$('oType').value,fromPlace:$('oFrom').value,toPlace:$('oTo').value,details:[$('oType').value,$('oDetails').value].filter(Boolean).join(' · ')});return false};
window.decideVac=async(id,action)=>{if(mode!=='full'){notice='◐ Urlaub entscheiden geht erst nach Backend-Update 2.1.';render();return}try{const r=await post({action:'vacationDecide',args:{token,id,action,requestId:'req_'+Date.now()}});if(!r.ok)throw new Error(r.error||'Fehlgeschlagen');notice='✅ Urlaub '+action+'.';await load()}catch(e){notice='⚠️ '+e.message;render()}};
window.orderStatusDispo=async(id,status)=>{if(mode!=='full'){notice='◐ Auftragsstatus ändern geht erst nach Backend-Update 2.1.';render();return}try{const r=await post({action:'orderStatus',args:{token,id,status,requestId:'req_'+Date.now()}});if(!r.ok)throw new Error(r.error||'Fehlgeschlagen');notice='✅ Auftrag '+status+'.';await load()}catch(e){notice='⚠️ '+e.message;render()}};
async function sendOrder(o){
 try{
  if(mode==='full'){const r=await post({action:'orderCreate',args:{token,...o,requestId:'req_'+Date.now()}});if(!r.ok)throw new Error(r.error||'Auftrag fehlgeschlagen')}
  else{const d=data.drivers.find(x=>x.id===o.driverId);const r=await post({action:'fahrt',name:'Admin',pin,fahrer:d?d.name:'',von:o.fromPlace,nach:o.toPlace,notiz:[o.title,o.details,o.pickupAt].filter(Boolean).join(' · '),zahlungsart:o.type||'PRÜFEN'});if(r&&r.ok===false)throw new Error(r.error||'Auftrag fehlgeschlagen')}
  notice='✅ Auftrag gesendet: '+o.title;await load();
 }catch(err){notice='⚠️ '+err.message;render()}
}
function calendar(){const base=new Date();base.setMonth(base.getMonth()+calOffset,1);const y=base.getFullYear(),m=base.getMonth(),days=new Date(y,m+1,0).getDate(),first=(new Date(y,m,1).getDay()+6)%7;let cells='';for(let i=0;i<first;i++)cells+='<div></div>';
 for(let d=1;d<=days;d++){const key=y+'-'+String(m+1).padStart(2,'0')+'-'+String(d).padStart(2,'0');const os=data.orders.filter(o=>String(o.pickupAt||'').slice(0,10)===key);const vs=arr(data.vacations).filter(v=>key>=String(v.fromDay).slice(0,10)&&key<=String(v.toDay).slice(0,10));cells+=`<div class="${key===new Date().toLocaleDateString('en-CA',{timeZone:'Europe/Berlin'})?'today':''}"><b>${d}</b>${os.slice(0,3).map(o=>`<span>${esc(o.title||'Auftrag')}</span>`).join('')}${vs.slice(0,2).map(v=>`<span class="vac">${esc(v.driverName||driverName(v.driverId))} ${esc(v.kind||'Urlaub')}</span>`).join('')}</div>`}
 const vacList=arr(data.vacations).length?`<section class="panel"><h2>🌴 Urlaub / Ferien / Krank</h2>${arr(data.vacations).map(v=>`<div class="row"><span class="grow"><b>${esc(v.driverName||driverName(v.driverId))}</b> · ${esc(v.kind||'Urlaub')} · ${esc(String(v.fromDay).slice(0,10))} bis ${esc(String(v.toDay).slice(0,10))} ${v.note?'· '+esc(v.note):''}</span><span class="pill open">${esc(v.status||'beantragt')}</span>${v.status==='beantragt'?`<button class="btn yellow" onclick="decideVac(${v.id},'genehmigt')">Genehmigen</button><button class="btn" onclick="decideVac(${v.id},'abgelehnt')">Ablehnen</button>`:''}</div>`).join('')}</section>`:'';
 return vacList+`<section class="panel"><div class="row"><h2 class="grow">📅 Kalender · ${base.toLocaleDateString('de-DE',{month:'long',year:'numeric'})}</h2><button class="btn" onclick="calOffset--;render()">‹</button><button class="btn" onclick="calOffset=0;render()">Heute</button><button class="btn" onclick="calOffset++;render()">›</button></div><div class="cal">${cells}</div><p class="muted">Aufträge und Urlaub/Ferien aus dem gemeinsamen Backend. Google-Kalender-Fahrten bleiben in der TaxiPro Zentrale.</p></section>`}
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
 if(low==='ja'&&pendingAiOrder){const o=pendingAiOrder;pendingAiOrder=null;await sendOrder(o);aiLog.push({from:'ai',text:'Auftrag gesendet: '+o.title});return false}
 if(low.startsWith('auftrag')){const d=data.drivers.find(x=>!x.isAdmin&&new RegExp('\\b'+x.name.toLowerCase().split(' ')[0]+'\\b').test(low));const time=(text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/)||[])[0];const route=text.split(/\bnach\b/i);pendingAiOrder={driverId:d?d.id:null,pickupAt:time?new Date().toLocaleDateString('en-CA',{timeZone:'Europe/Berlin'})+'T'+time:null,title:text.replace(/^auftrag\s*/i,''),fromPlace:'',toPlace:route[1]?route[1].trim():'',type:'PRÜFEN',details:'PRÜFEN · Per AI Dispo-Assistent'};aiLog.push({from:'ai',text:'Prüfen: Auftrag '+(d?'für '+d.name:'offen')+(time?' um '+time:' ohne Zeit')+(pendingAiOrder.toPlace?' nach '+pendingAiOrder.toPlace:'')+'. Fahrtart PRÜFEN. Mit „ja“ senden, sonst neu formulieren.'});render();return false}
 if(low.includes('offene')||low.includes('aufträge')||low.includes('auftraege')){const o=data.orders.filter(x=>!['erledigt','gelöscht','abgesagt'].includes(String(x.status).toLowerCase()));aiLog.push({from:'ai',text:o.length?o.length+' offene Aufträge: '+o.slice(0,5).map(x=>x.title).join(' · '):'Keine offenen Aufträge.'});render();return false}
 if(low.includes('verkehr')||low.includes('stau')){aiLog.push({from:'ai',text:traffic.length?traffic.length+' Verkehrsmeldungen. Erste: '+traffic.slice(0,3).map(x=>x.road+' '+x.title).join(' · '):'Gerade keine Verkehrsmeldung geladen.'});view='karte';render();return false}
 if(low.includes('kunde')){view='kunden';aiLog.push({from:'ai',text:customersList().length+' Kunden gefunden. Bereich Kunden geöffnet.'});render();return false}
 if(low.includes('abrechnung')||low.includes('unterschrift')||low.includes('dmrz')||low.includes('verbindung')){view=low.includes('dmrz')?'dmrz':low.includes('unterschrift')?'unterschriften':low.includes('verbindung')?'verbindungen':'abrechnung';aiLog.push({from:'ai',text:'Bereich geöffnet.'});render();return false}
 if(low.includes('status')||low.includes('übersicht')||low.includes('uebersicht')){const w=data.drivers.filter(d=>status(d.id)[0]==='work').length;aiLog.push({from:'ai',text:w+' im Dienst, '+data.locations.length+' live, '+data.orders.length+' Aufträge, '+traffic.length+' Verkehrsmeldungen, '+data.messages.length+' Nachrichten.'});render();return false}
 aiLog.push({from:'ai',text:'Verstanden. Für einen Auftrag bitte mit „Auftrag …“ beginnen, für Gruppe mit „Gruppe: …“.'});render();return false};
async function sendChat(text,group){try{if(mode==='full'){const r=await post({action:'messageSend',args:{token,group,text,requestId:'req_'+Date.now()}});if(!r.ok)throw new Error(r.error)}else{const r=await post({action:'chat',name:'Admin',pin,text,gruppe:group?'Alle':'Zentrale'});if(r&&r.ok===false)throw new Error(r.error)}notice='✅ Nachricht gesendet.';await load()}catch(e){notice='⚠️ '+e.message;render()}}
window.voice=()=>{const SR=window.SpeechRecognition||window.webkitSpeechRecognition;if(!SR){notice='🎙 Sprache auf diesem Gerät nicht verfügbar. Bitte tippen.';render();return}const r=new SR();r.lang='de-DE';r.onresult=e=>{$('aiText').value=e.results[0][0].transcript};r.start()};
async function loadTraffic(){if(Date.now()-trafficAt<180000)return;trafficAt=Date.now();try{const roads=['A1','A3','A4','A57','A59','A61','A555','A560','A562','A565'];const jobs=[];for(const road of roads)for(const svc of['warning','roadworks','closure'])jobs.push(fetch('https://verkehr.autobahn.de/o/autobahn/'+road+'/services/'+svc).then(r=>r.json()).then(d=>arr(d[svc]).filter(x=>!x.future||svc==='closure').map(x=>({road,svc,title:x.title,delay:Number(x.delayTimeValue||0),lat:Number(x.coordinate&&x.coordinate.lat),lng:Number(x.coordinate&&x.coordinate.long),geometry:x.geometry}))).catch(()=>[]));traffic=(await Promise.all(jobs)).flat().filter(x=>isFinite(x.lat)&&Math.hypot((x.lat-50.627)*111,(x.lng-7.022)*71)<95).sort((a,b)=>(b.delay||0)-(a.delay||0));if(data&&pin&&(view==='dashboard'||view==='karte'))render()}catch(e){}}
function initMap(){const el=$('map');if(!el||!window.MapHelpers)return;const places=freshLoc().map(l=>({label:driverName(l.driverId),lat:l.lat,lng:l.lng,driverId:l.driverId}));
 const lines={type:'FeatureCollection',features:traffic.filter(x=>x.geometry&&x.geometry.type==='LineString').map(x=>({type:'Feature',geometry:x.geometry,properties:{kind:x.svc,title:x.title}}))};
 const points={type:'FeatureCollection',features:traffic.map(x=>({type:'Feature',geometry:{type:'Point',coordinates:[x.lng,x.lat]},properties:{kind:x.svc,title:x.title}}))};
 const color=['match',['get','kind'],'warning','#d92d20','roadworks','#f79009','closure','#111827','#d92d20'];
 try{if(mapHandle&&mapHandle.destroy)mapHandle.destroy();mapHandle=MapHelpers.mountMap(el,{places,center:(mapFollow&&places.find(x=>x.driverId===selectedDriver))||places[0]||{lat:50.627,lng:7.022},zoom:mapZoom,baseStyle:'light',overlays:[{id:'traffic',data:lines,layers:[{id:'tl',type:'line',source:'traffic',paint:{'line-color':color,'line-width':5,'line-opacity':.9}}]},{id:'tp',data:points,layers:[{id:'tpt',type:'circle',source:'tp',paint:{'circle-color':color,'circle-radius':6,'circle-stroke-color':'#fff','circle-stroke-width':2}}]}],marker:p=>`<div style="background:#f2b705;border:2px solid #111827;border-radius:999px;padding:4px 8px;font-weight:800">🚕 ${esc(p.label)}</div>`,tooltip:f=>f.properties.title||'Verkehr'},()=>{el.innerHTML='<p style="padding:20px">Karte lädt nicht. Fahrerliste und Meldungen bleiben verfügbar.</p>'})}catch(e){el.innerHTML='<p style="padding:20px">Karte nicht verfügbar.</p>'}}
function mapPanel(){return`<section class="panel"><div class="row wrap"><h2 class="grow">🗺 Live Tracker · 3D · Verkehr</h2><button class="btn ${map3d?'yellow':''}" onclick="map3d=!map3d;render()">${map3d?'2D':'3D Gebäude'}</button><button class="btn ${mapFollow?'yellow':''}" onclick="mapFollow=!mapFollow;render()">Folgen</button><button class="btn" onclick="mapZoom=Math.max(9,mapZoom-1);render()">−</button><button class="btn" onclick="mapZoom=Math.min(18,mapZoom+1);render()">+</button></div><div class="map3dwrap ${map3d?'is3d':''}"><div id="map"></div></div><p class="map-note">🔴 Stau/Warnung · 🟠 Baustelle · ⚫ Sperrung · 🚕 Fahrer nur während Schicht. Quelle: Autobahn GmbH des Bundes.</p>
${traffic.slice(0,8).map(x=>`<div class="row"><span>${x.svc==='warning'?'🔴':x.svc==='roadworks'?'🚧':'⛔'}</span><span class="grow"><b>${esc(x.road)}</b> ${esc(x.title||'')}</span></div>`).join('')||'<p class="muted">Verkehr wird geladen …</p>'}</section>`}

const TAXIPRO='../../index.html?mode=dispatch';
function tpLink(view,label){return `<a class="btn" target="_blank" rel="noopener" href="${TAXIPRO}#view=${view}">${label} ↗</a>`}
function customersList(){const fromOv=arr(overview&&overview.customers).map(c=>({name:c.name,detail:[c.type,c.area,c.address,c.phone].filter(Boolean).join(' · ')}));
 const seen=new Set(fromOv.map(c=>String(c.name).toLowerCase()));const fromOrders=[];
 data.orders.forEach(o=>{const n=String(o.title||'').trim();if(n&&!seen.has(n.toLowerCase())){seen.add(n.toLowerCase());fromOrders.push({name:n,detail:[o.fromPlace,o.toPlace].filter(Boolean).join(' → ')})}});
 return [...fromOv,...fromOrders].filter(c=>!query||(c.name+' '+c.detail).toLowerCase().includes(query.toLowerCase()))}
function searchBar(ph){return `<form class="form" onsubmit="return false"><label class="full">🔎 Suche<input value="${esc(query)}" placeholder="${ph}" oninput="query=this.value;render();const i=document.querySelector('.form input');i.focus();i.setSelectionRange(i.value.length,i.value.length)"></label></form>`}
function customersPanel(){const list=customersList();return `<section class="panel"><div class="row"><h2 class="grow">👥 Kunden (${list.length})</h2>${tpLink('customers','TaxiPro Kunden')}</div>${searchBar('Name, Adresse, Bereich …')}
 ${list.slice(0,80).map(c=>`<div class="row"><span class="avatar">👤</span><span class="grow"><b>${esc(c.name)}</b><br><span class="muted small">${esc(c.detail||'')}</span></span><button class="btn" onclick="go('auftraege')">Auftrag</button></div>`).join('')||'<p class="muted">Keine Kunden im Backend. In TaxiPro Kunden pflegen oder unten anlegen (nach Backend-Update 2.0).</p>'}</section>
 <section class="panel"><h2>➕ Kunde anlegen</h2><form class="form" onsubmit="return saveRecord(event,'customerSave',{name:cName.value,address:cAddr.value,phone:cPhone.value,type:cType.value,area:cArea.value})">
 <label>Name<input id="cName" required></label><label>Telefon<input id="cPhone"></label><label class="full">Adresse<input id="cAddr"></label>
 <label>Art<select id="cType"><option>KTS</option><option>RE</option><option>Bar</option><option>Privat</option></select></label><label>Bereich / Ziel<input id="cArea"></label>
 <button class="btn yellow full">Kunde speichern</button></form></section>`}
function billingPanel(){const rows=arr(overview&&overview.billing);const done=data.orders.filter(o=>String(o.status).toLowerCase()==='erledigt').length;
 const open=data.orders.filter(o=>!['erledigt','gelöscht','abgesagt'].includes(String(o.status).toLowerCase())).length;
 return `<section class="kpis"><div class="kpi"><b>${open}</b><span>🚕 Offen</span></div><div class="kpi"><b>${done}</b><span>✅ Erledigt</span></div><div class="kpi"><b>${rows.length}</b><span>🧾 Abrechnungen</span></div></section>
 <section class="panel"><div class="row"><h2 class="grow">🧾 Abrechnung KTS / RE</h2>${tpLink('kts-module','Krankenfahrten')}${tpLink('re-module','Rechnungsfahrten')}${tpLink('monthly-list','Monatslisten')}</div>
 <p class="muted">Regel: Kunde + Bereich + Verordnung/Genehmigung + Ziel. Nur Dauerfahrten in Kundentabellen, RE-Preise immer eintragen, nichts doppelt abrechnen.</p>
 ${rows.map(r=>`<div class="row"><span class="grow"><b>${esc(r.customer)}</b> · ${esc(r.area||'')} · ${esc(r.month||'')}<br><span class="muted small">${esc(r.note||'')}</span></span><b>${esc(r.amount||'')}</b><span class="pill open">${esc(r.status||'offen')}</span></div>`).join('')||'<p class="muted">Noch keine Abrechnungszeilen im neuen Backend. Monatslisten/KTS/RE in TaxiPro öffnen.</p>'}</section>
 <section class="panel"><h2>➕ Abrechnung eintragen</h2><form class="form" onsubmit="return saveRecord(event,'billingSave',{customer:bCust.value,area:bArea.value,month:bMonth.value,amount:bAmount.value,status:bStatus.value,note:bNote.value})">
 <label>Kunde<input id="bCust" required></label><label>Bereich<input id="bArea"></label><label>Monat<input id="bMonth" placeholder="2026-12"></label><label>Betrag<input id="bAmount" placeholder="0,00 €"></label>
 <label>Status<select id="bStatus"><option>offen</option><option>eingereicht</option><option>bezahlt</option><option>PRÜFEN</option></select></label><label>Notiz<input id="bNote"></label>
 <button class="btn yellow full">Speichern</button></form></section>`}
function signaturesPanel(){const rows=arr(overview&&overview.signatures);return `<section class="panel"><div class="row"><h2 class="grow">✍️ Monatszettel & Unterschriften</h2>${tpLink('signatures','TaxiPro Unterschriften')}${tpLink('monthly-list','Monatslisten')}</div>
 <p class="muted">Ein Server für alle Kunden, privater Link je Zettel, Meldung nur an info@meckenheim-taxi.de mit PDF. Nur gefahrene Fahrten, Schwarz-Weiß-Druck.</p>
 ${rows.map(r=>`<div class="row"><span class="grow"><b>${esc(r.customer)}</b> · ${esc(r.month||'')}<br><span class="muted small">${esc(r.note||'')}</span></span><span class="pill open">${esc(r.status||'offen')}</span>${r.link?`<a class="btn" target="_blank" rel="noopener" href="${esc(r.link)}">Link ↗</a>`:''}<button class="btn" onclick="sigStatus(${r.id},'unterschrieben')">✓ Unterschrieben</button><button class="btn" onclick="sigStatus(${r.id},'PRÜFEN')">PRÜFEN</button><button class="btn" onclick="shareText('Unterschrift ${esc(r.customer)} ${esc(r.month||'')} ${esc(r.status||'offen')} ${esc(r.link||'')}')">Teilen</button></div>`).join('')||'<p class="muted">Noch keine Unterschriftenzeilen im neuen Backend.</p>'}</section>
 <section class="panel"><h2>➕ Unterschrift verfolgen</h2><form class="form" onsubmit="return saveRecord(event,'signatureSave',{customer:sCust.value,month:sMonth.value,status:sStatus.value,link:sLink.value,note:sNote.value})">
 <label>Kunde<input id="sCust" required></label><label>Monat<input id="sMonth" placeholder="2026-12"></label>
 <label>Status<select id="sStatus"><option>offen</option><option>gesendet</option><option>unterschrieben</option><option>PRÜFEN</option></select></label><label>Link<input id="sLink"></label>
 <label class="full">Notiz<input id="sNote"></label><button class="btn yellow full">Speichern</button></form></section>`}
function dmrzPanel(){const rows=arr(overview&&overview.dmrz);return `<section class="panel"><h2>🏥 DMRZ / DAVASO Korrekturen</h2>
 <p class="muted">Originalrechnung bleibt Anker. Kürzung/Korrektur/Nachreichung klar mit Bezug, kein Betrag doppelt, Zahlung nur mit echtem Kontoauszugsdatum.</p>
 ${rows.map(r=>`<div class="row"><span class="grow"><b>${esc(r.invoice)}</b>${r.original?' · Original '+esc(r.original):''}<br><span class="muted small">${esc(r.note||'')}</span></span><b>${esc(r.amount||'')}</b><span class="pill open">${esc(r.status||'offen')}</span></div>`).join('')||'<p class="muted">Noch keine DMRZ-Zeilen im neuen Backend. Bekannte offene Korrekturen stehen in den Taxi-Unterlagen, nicht geraten eintragen.</p>'}</section>
 <section class="panel"><h2>➕ DMRZ-Vorgang eintragen</h2><form class="form" onsubmit="return saveRecord(event,'dmrzSave',{invoice:dInv.value,original:dOrig.value,amount:dAmount.value,status:dStatus.value,note:dNote.value})">
 <label>Rechnung / Korrektur<input id="dInv" required></label><label>Originalrechnung<input id="dOrig"></label><label>Betrag<input id="dAmount"></label>
 <label>Status<select id="dStatus"><option>offen</option><option>eingereicht</option><option>bezahlt</option><option>PRÜFEN</option></select></label>
 <label class="full">Notiz<input id="dNote"></label><button class="btn yellow full">Speichern</button></form></section>`}
function connectionsPanel(){const c=(overview&&overview.connections)||{};
 const card=(icon,name,state,desc,href,label)=>`<section class="panel"><h2>${icon} ${name}</h2><p><span class="pill ${state==='live'?'work':state==='link'?'open':'pause'}">${state==='live'?'● live verbunden':state==='link'?'↗ verlinkt':'◐ Backend-Update nötig'}</span></p><p class="muted">${desc}</p>${href?`<a class="btn yellow" target="_blank" rel="noopener" href="${href}">${label} ↗</a>`:''}</section>`;
 return `<div class="grid"><div>
 ${card('📅','Google Kalender',c.calendar&&c.calendar.ok?'live':'link','Betriebskalender info@meckenheim-taxi.de, Europe/Berlin. Fahrten nur dort, privat strikt getrennt.','https://calendar.google.com/','Kalender öffnen')}
 ${card('📊','Google Sheets',c.sheets&&c.sheets.ok?'live':'link','Gemeinsame Datenbank: Fahrer, Schicht, Aufträge, Chat, Kunden, Abrechnung, Unterschriften, DMRZ.',(c.sheets&&c.sheets.url)||'https://docs.google.com/spreadsheets/d/1iV5_XYDIVF3suJQkXLfwwsP2DbTecih271gxmyEQc2M/edit','Datenbank öffnen')}
 ${card('🗂','Google Drive',c.drive&&c.drive.ok?'live':'link','Bilder, Scans, Verordnungen/Genehmigungen im Kundenordner ablegen und verlinken.','https://drive.google.com/','Drive öffnen')}
 ${card('💬','Chat & Gruppenchat',mode==='full'?'live':'update','Fahrer-App Chat, Gruppenchat, Fotos und Scans laufen über dasselbe Backend.','../','Fahrer-App öffnen')}
 </div><div>
 ${card('🗺','Live-Karte & Verkehr','live','Fahrer nur in Schicht, Stau/Baustellen/Sperrungen direkt in der Karte (Autobahn GmbH).',null,'')}
 ${card('🏢','TaxiPro Zentrale','link','Krankenfahrten, Rechnungsfahrten, Serien, Monatslisten, Unterschriften, Kunden, Kalender.','../../dispatch.html','Zentrale öffnen')}
 ${card('⚙️','Apps Script Backend',overview?'live':'update','Version 2.0 bringt Kunden/Abrechnung/Unterschriften/DMRZ + Kalender/Sheets/Drive-Status. Gleiche /exec-URL bleibt.','https://script.google.com/home/projects/1qvmN9jI7YqsSYWOf6lIhyfemriffShBvE0rU8kQ-PwWxpXmFXX5ew3CJ/edit','Backend öffnen')}
 ${card('🐙','GitHub Pages','live','Gleicher Link für Fahrer-App und Dispo, Updates automatisch über Internet.','https://github.com/Sero91ak/taxipro-dispatch','Repo öffnen')}
 </div></div>`}
function chatPanel(){const msgs=[...data.messages].slice(-40).reverse();
 return `<section class="panel"><h2>💬 Chat · Gruppe & Fahrer</h2>
 <form class="form" onsubmit="return chatSend(event)"><label>An<select id="chatTo" onchange="chatTarget=this.value">
 <option value="gruppe" ${chatTarget==='gruppe'?'selected':''}>👥 Gruppe alle</option>
 ${data.drivers.filter(d=>!d.isAdmin).map(d=>`<option value="${d.id}" ${String(chatTarget)===String(d.id)?'selected':''}>${esc(d.name)} · ${esc(d.vehicle||'')}</option>`).join('')}</select></label>
 <label class="full">Nachricht<input id="chatText" required placeholder="Nachricht an Fahrer oder Gruppe …"></label>
 <button class="btn yellow full">Senden</button></form></section>
 <section class="panel"><h2>Letzte Nachrichten</h2>${msgs.map(m=>`<div class="msg"><b>${esc(m.driverName||driverName(m.driverId))}</b> <span class="muted small">${fmt(m.createdAt)} · ${esc(m.direction||'')}</span><br>${esc(m.text||m.kind||'')}${m.imageUrl?`<br><img src="${m.imageUrl}" alt="Bild" style="max-width:320px;width:100%;border-radius:12px;margin-top:6px">`:''}</div>`).join('')||'<p class="muted">Noch keine Nachrichten.</p>'}</section>`}
window.chatSend=async e=>{e.preventDefault();const t=$('chatText').value.trim();if(!t)return false;
 try{if(mode==='full'){const group=chatTarget==='gruppe';const r=await post({action:'messageSend',args:{token,group,driverId:group?null:Number(chatTarget),text:t,requestId:'req_'+Date.now()}});if(!r.ok)throw new Error(r.error||'Senden fehlgeschlagen')}
 else{const d=data.drivers.find(x=>String(x.id)===String(chatTarget));const r=await post({action:'chat',name:'Admin',pin,text:t,gruppe:chatTarget==='gruppe'?'Alle':'Zentrale',fahrer:d?d.name:''});if(r&&r.ok===false)throw new Error(r.error||'Senden fehlgeschlagen')}
 notice='✅ Nachricht gesendet.';await load()}catch(err){notice='⚠️ '+err.message;render()}return false};
window.saveRecord=async(e,action,args)=>{e.preventDefault();
 if(mode!=='full'||!overview){notice='◐ Dafür Backend 2.0 im Apps Script bereitstellen (gleiche /exec-URL). Bis dahin TaxiPro-Modul nutzen.';render();return false}
 try{const r=await post({action,args:{token,...args}});if(!r.ok)throw new Error(r.error||'Speichern fehlgeschlagen');notice='✅ Gespeichert.';await load()}
 catch(err){notice='⚠️ '+err.message;render()}return false};

function dayKey(t){return new Date(t).toLocaleDateString('en-CA',{timeZone:'Europe/Berlin'})}
window.shareText=async text=>{try{if(navigator.share)await navigator.share({text});else{await navigator.clipboard.writeText(text);notice='✅ Kopiert zum Weiterleiten.';render()}}catch(e){}};
window.selectDriver=id=>{selectedDriver=id;view='fahrer';render()};
window.sigStatus=async(id,status)=>{try{const r=await post({action:'signatureUpdate',args:{token,id,status,read:true}});if(!r.ok)throw new Error(r.error||'Backend 3.0 nötig');notice='✅ Unterschrift '+status+'.';await load()}catch(e){notice='⚠️ '+e.message;render()}};
window.assignCalendar=async(sel,eventId)=>{try{const r=await post({action:'calendarAssign',args:{token,eventId,driverId:sel.value?Number(sel.value):null,status:sel.value?'zugeordnet':'offen'}});if(!r.ok)throw new Error(r.error||'Backend 3.0 nötig');notice='✅ Fahrer zugeordnet. Kalender wurde nicht verändert.';await load()}catch(e){notice='⚠️ '+e.message;render()}};
window.saveDriverDispo=async e=>{e.preventDefault();const d=data.drivers.find(x=>x.id===selectedDriver);if(!d)return false;
 try{const r=await post({action:'driverSave',args:{token,id:d.id,name:fdName.value,vehicle:fdVehicle.value,vehicleNumber:fdNum.value?Number(fdNum.value):null,color:fdColor.value,avatar:d.avatar||'car',gender:d.gender||'m',active:Number(fdActive.value),blitzer:Number(fdBlitzer.value),pin:fdPin.value||undefined,requestId:'req_'+Date.now()}});if(!r.ok||(r.result&&r.result.ok===false))throw new Error(r.error||(r.result&&r.result.error)||'Speichern fehlgeschlagen');notice='✅ Fahrer gespeichert.';await load()}catch(err){notice='⚠️ '+err.message;render()}return false};
window.loadTrack=async()=>{trackFrom=trFrom.value;trackTo=trTo.value;trackDriver=trDriver.value;await load();view='strecken';render()};
window.exportTrack=()=>{const rows=[['Fahrer','Tag','km','Max km/h','Punkte']];arr(trackData&&trackData.summary).forEach(x=>arr(x.days).forEach(d=>rows.push([x.driverName,d.day,d.distanceKm,d.maxSpeedKmh,d.points])));
 const blob=new Blob(['\ufeff'+rows.map(r=>r.join(';')).join('\n')],{type:'text/csv'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='strecken-'+trackFrom+'_'+trackTo+'.csv';a.click()};
function matrixPanel(){const today=dayKey(Date.now()),trips=calendarTrips.filter(x=>dayKey(x.start)===today&&!x.allDay),un=trips.filter(x=>!x.driverId).length;
 const sig=arr(overview&&overview.signatureNotifications).length||arr(overview&&overview.signatures).filter(x=>x.status!=='unterschrieben').length;
 const fast=arr(trackData&&trackData.summary).filter(x=>x.maxSpeedKmh>100).length,next=trips.find(x=>x.start>Date.now());
 return `<section class="matrix"><button onclick="go('fahrten')"><b>${trips.length}</b><span>📅 Kalenderfahrten heute</span><small>${un} ohne Fahrer · nur lesen</small></button>
 <button onclick="go('karte')"><b>${freshLoc().length}</b><span>📍 Live Tracker</span><small>3D · Geschwindigkeit · nur Schicht</small></button>
 <button onclick="go('unterschriften')"><b>${sig}</b><span>✍️ Unterschriften-Meldungen</span><small>offen / PRÜFEN</small></button>
 <button onclick="go('strecken')"><b>${fast}</b><span>⚠️ Tempo-Auffälligkeiten</span><small>Tag / Monat / GPS</small></button>
 <button onclick="go('fahrer')"><b>${data.drivers.filter(d=>status(d.id)[0]==='work').length}</b><span>👨‍✈️ Fahrer koordinieren</span><small>bearbeiten · ansetzen · Chat</small></button>
 <button onclick="go('chat')"><b>${data.messages.filter(m=>!m.readByAdmin).length}</b><span>💬 Neue Nachrichten</span><small>Gruppe · Fotos · Scans</small></button></section>
 ${next?`<section class="panel nexttrip"><b>Nächste Kalenderfahrt ${fmt(next.start)}</b><span>${esc(next.title)} · ${esc(next.type)} · ${esc(driverName(next.driverId))}</span><button class="btn yellow" onclick="go('fahrten')">Öffnen</button></section>`:''}`}
function calendarTripsPanel(){const list=[...calendarTrips].filter(x=>!x.allDay).sort((a,b)=>a.start-b.start);
 return `<section class="panel"><div class="row wrap"><h2 class="grow">📅 Fahrtenliste aus Google Kalender (${list.length})</h2><span class="pill work">🔒 Nur lesen</span><a class="btn" target="_blank" rel="noopener" href="https://calendar.google.com/">Kalender öffnen ↗</a></div>
 <p class="muted">Alles aus info@meckenheim-taxi.de erscheint hier. <b>Hier wird nichts gelöscht oder verändert.</b> Löschen/Ändern nur direkt im Google Kalender. Fahrer-Zuordnung ist eine sichere Dispo-Notiz daneben.</p>
 ${calendarError?`<div class="notice">⚠️ ${esc(calendarError)} Nach Backend-Deploy 3.0 erscheinen die Fahrten automatisch.</div>`:''}
 ${list.map(x=>`<article class="trip"><div class="trip-time"><b>${fmt(x.start)}</b><span class="pill ${x.type.startsWith('KTS')?'pause':x.type==='RE'?'open':'off'}">${esc(x.type)}</span></div>
 <div class="grow"><b>${esc(x.title)}</b>${x.location?`<br><span class="muted small">📍 ${esc(x.location)}</span>`:''}${x.description?`<details><summary>Details</summary><p class="small">${esc(x.description)}</p></details>`:''}</div>
 <label class="assign">Fahrer ansetzen<select onchange="assignCalendar(this,'${esc(x.id)}')"><option value="">Offen</option>${data.drivers.filter(d=>!d.isAdmin&&d.active!==0).map(d=>`<option value="${d.id}" ${x.driverId===d.id?'selected':''}>${esc(d.name)} · ${esc(d.vehicle||'')}</option>`).join('')}</select></label>
 <div class="trip-actions"><button class="btn" onclick="shareText('${esc(fmt(x.start)+' '+x.title+' '+x.type)}')">Teilen</button>${x.location?`<a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(x.location)}">Navigation</a>`:''}</div></article>`).join('')||'<p class="muted">Keine Kalenderfahrten im Zeitraum.</p>'}</section>`}
function trackPanel(){const sum=arr(trackData&&trackData.summary);
 return `<section class="panel"><h2>🧭 Strecken-, Tages- & Monatskontrolle</h2><p class="muted">GPS-Punkte nur während laufender Schicht. Pause/Ende stoppt und löscht Live-Position; Verlauf bleibt für Kontrolle.</p>
 <form class="form" onsubmit="event.preventDefault();loadTrack()"><label>Von<input id="trFrom" type="date" value="${trackFrom}"></label><label>Bis<input id="trTo" type="date" value="${trackTo}"></label>
 <label>Fahrer<select id="trDriver"><option value="">Alle</option>${data.drivers.filter(d=>!d.isAdmin).map(d=>`<option value="${d.id}" ${String(trackDriver)===String(d.id)?'selected':''}>${esc(d.name)}</option>`).join('')}</select></label>
 <button class="btn yellow">Kontrolle laden</button><button type="button" class="btn" onclick="exportTrack()">CSV exportieren</button></form>
 ${sum.map(x=>`<div class="row wrap"><span class="grow"><b>${esc(x.driverName)}</b><br><span class="muted small">${x.points} GPS-Punkte · Ø ${x.avgSpeedKmh} km/h</span></span><b>${x.distanceKm} km</b><span class="pill ${x.maxSpeedKmh>100?'pause':'work'}">Max ${x.maxSpeedKmh} km/h</span></div>
 ${arr(x.days).map(d=>`<div class="row small"><span class="grow">${esc(d.day)}</span><span>${d.distanceKm} km</span><span>Max ${d.maxSpeedKmh} km/h</span></div>`).join('')}`).join('')||'<p class="muted">Noch keine GPS-Streckenpunkte. Sie entstehen automatisch, sobald ein Fahrer in Schicht mit Standort-Erlaubnis fährt (Backend 3.0).</p>'}</section>`}
function driverEditPanel(){const d=data.drivers.find(x=>x.id===selectedDriver)||data.drivers.find(x=>!x.isAdmin);if(!d)return'';selectedDriver=d.id;
 return `<section class="panel"><h2>👨‍✈️ Fahrer bearbeiten & ansetzen</h2><form class="form" onsubmit="return saveDriverDispo(event)">
 <label>Name<input id="fdName" value="${esc(d.name)}" required></label><label>Wagen / Text<input id="fdVehicle" value="${esc(d.vehicle||'')}"></label>
 <label>Wagennummer<select id="fdNum"><option value="">–</option>${[1,2,3,4,5,6,7,8,9,10,11,12].map(n=>`<option ${Number(d.vehicleNumber)===n?'selected':''}>${n}</option>`).join('')}</select></label>
 <label>Farbe<input id="fdColor" type="color" value="${esc(d.color||'#f2b705')}"></label>
 <label>Aktiv<select id="fdActive"><option value="1" ${d.active!==0?'selected':''}>Aktiv</option><option value="0" ${d.active===0?'selected':''}>Inaktiv</option></select></label>
 <label>Blitzer-Bereich<select id="fdBlitzer"><option value="0">Nicht frei</option><option value="1" ${d.blitzer?'selected':''}>Freigegeben</option></select></label>
 <label>Neue eigene PIN (leer = bleibt)<input id="fdPin" inputmode="numeric" maxlength="8" autocomplete="off"></label>
 <button class="btn yellow full">Fahrer speichern</button></form>
 <div class="row wrap"><button class="btn" onclick="chatTarget='${d.id}';go('chat')">💬 Nachricht</button><button class="btn" onclick="go('auftraege')">🚕 Auftrag ansetzen</button><button class="btn" onclick="trackDriver='${d.id}';go('strecken')">🧭 Strecken</button><button class="btn" onclick="mapFollow=true;go('karte')">📍 Live verfolgen</button></div></section>`}

function render(){
 if(!data)return renderLogin();
 const saved={};document.querySelectorAll('input[id],textarea[id],select[id]').forEach(el=>saved[el.id]=el.value);
 const ae=document.activeElement,aeId=ae&&ae.id,aeVal=ae&&ae.value,mainEl=document.querySelector('main'),scrollTop=mainEl?mainEl.scrollTop:0;
 const titles={dashboard:'🌐 Next Generation Matrix',fahrten:'📅 Kalender-Fahrtenliste',karte:'🗺 Live Tracker 3D',strecken:'🧭 Strecken-Kontrolle',fahrer:'👨‍✈️ Fahrer',auftraege:'🚕 Aufträge',kalender:'📅 Kalender',kunden:'👥 Kunden',chat:'💬 Chat',abrechnung:'🧾 Abrechnung',unterschriften:'✍️ Unterschriften',dmrz:'🏥 DMRZ',verbindungen:'🔌 Verbindungen',ai:'🤖 AI & Live-Kommunikation'};
 let body='';
 if(view==='dashboard')body=matrixPanel()+kpis()+`<section class="panel"><div class="row" style="flex-wrap:wrap;gap:8px"><b class="grow">🔌 Alle Verbindungen</b><button class="btn" onclick="go('kalender')">📅 Kalender</button><button class="btn" onclick="go('kunden')">👥 Kunden</button><button class="btn" onclick="go('chat')">💬 Chat</button><button class="btn" onclick="go('abrechnung')">🧾 Abrechnung</button><button class="btn" onclick="go('unterschriften')">✍️ Unterschriften</button><button class="btn" onclick="go('dmrz')">🏥 DMRZ</button><button class="btn yellow" onclick="go('verbindungen')">🔌 Status</button></div></section>`+`<div class="grid"><div>${mapPanel()}<section class="panel"><h2>🚕 Aufträge</h2>${orderRows(12)}</section></div><div><section class="panel"><h2>👨‍✈️ Fahrer live</h2>${driverRows()}</section>${aiPanel()}</div></div>`;
 else if(view==='fahrten')body=calendarTripsPanel();
 else if(view==='strecken')body=trackPanel();
 else if(view==='karte')body=`<div class="grid"><div>${mapPanel()}</div><section class="panel"><h2>👨‍✈️ Fahrerliste</h2>${driverRows()}</section></div>`;
 else if(view==='fahrer')body=`<div class="grid"><section class="panel"><h2>👨‍✈️ Alle Fahrer · antippen zum Bearbeiten</h2>${driverRows()}</section><div>${driverEditPanel()}</div></div>`;
 else if(view==='auftraege')body=`<div class="grid"><section class="panel"><h2>🚕 Aufträge</h2>${orderRows(80)}</section><div>${orderForm()}</div></div>`;
 else if(view==='kalender')body=calendarTripsPanel()+calendar()+`<section class="panel"><h2>🚕 Kommende Aufträge</h2>${orderRows(30)}</section>`;
 else if(view==='kunden')body=customersPanel();
 else if(view==='chat')body=`<div class="grid"><div>${chatPanel()}</div><div>${aiPanel()}</div></div>`;
 else if(view==='abrechnung')body=billingPanel();
 else if(view==='unterschriften')body=signaturesPanel();
 else if(view==='dmrz')body=dmrzPanel();
 else if(view==='verbindungen')body=connectionsPanel();
 else if(view==='ai')body=`<div class="grid"><div>${aiPanel()}</div><div>${orderForm()}</div></div>`;
 $('app').innerHTML=`<div class="shell"><aside class="side"><div class="brand">🚕 Taxi-Zentrum<small>Dispo Dashboard</small></div>
 ${Object.entries(titles).map(([k,v])=>`<button class="nav ${view===k?'on':''}" onclick="go('${k}')">${v}</button>`).join('')}
 <span class="sp"></span><a href="../">📱 Fahrer-App</a><a href="../../">🏢 TaxiPro Zentrale</a><button class="nav" onclick="logout()">Abmelden</button><div class="sync">Sync ${lastSync?fmt(lastSync):'–'} · ${esc(mode)} · v3.0.0</div></aside>
 <main><div class="top"><div><h1>${titles[view]}</h1><p>Smartphone · Tablet · Desktop gleich · Live alle 15 Sekunden · ${navigator.onLine===false?'Offline':'Online'} · Sync ${lastSync?fmt(lastSync):'–'} · ${esc(mode)}</p></div><span class="sp"></span><button class="btn" onclick="load()">↻ Aktualisieren</button><button class="btn yellow" onclick="go('auftraege')">＋ Auftrag</button></div>
 ${notice?`<div class="notice">${esc(notice)}</div>`:''}${body}</main></div>`;
 Object.entries(saved).forEach(([id,v])=>{const el=$(id);if(el&&el.value!==v)el.value=v});
 const m2=document.querySelector('main');if(m2&&scrollTop)m2.scrollTop=scrollTop;
 if(aeId&&$(aeId)&&aeVal){const el=$(aeId);el.focus({preventScroll:true});if(el.setSelectionRange)try{el.setSelectionRange(el.value.length,el.value.length)}catch(e){}}
 if(view==='dashboard'||view==='karte')setTimeout(initMap,30);
}
setInterval(()=>{if(pin&&data&&!document.hidden)load()},15000);
document.addEventListener('keydown',e=>{if(!data||e.metaKey||e.ctrlKey||e.altKey)return;const tag=(document.activeElement||{}).tagName;if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT')return;const views=['dashboard','fahrten','karte','strecken','fahrer','auftraege','kalender','kunden','chat','abrechnung','unterschriften'];const i=Number(e.key)-1;if(views[i])go(views[i]);if(e.key==='/'){e.preventDefault();const inp=document.querySelector('.form input');if(inp)inp.focus()}});
load();
