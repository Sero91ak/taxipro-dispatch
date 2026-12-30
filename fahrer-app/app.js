'use strict';
const $app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const KIND = {urlaub:'Urlaub',ferien:'Ferien',krank:'Krank',frei:'Frei'};
const COLORS = ['#f2b705','#2563eb','#db2777','#7c3aed','#059669','#0891b2','#ea580c','#65a30d','#111111','#b42318'];
let apiUrl = (window.TAXI_APP_CONFIG && window.TAXI_APP_CONFIG.API_URL) || localStorage.getItem('taxi-api-url') || '';
let token = localStorage.getItem('taxi-token') || '';
let boot = null, state = null, tab = 'start', selectedDriver = null, pin = '', setupStep = false, loginStep = 'drivers';
let chatDriver = null, chatMode='dispo', scanEditor=null, pendingImage = null, calCursor = null, watchId = null, wakeLock = null, lastLocSent = 0, locStatus = 'aus';
let busy = false, notice = '', error = '', lastSync = 0, backendVersion = '', formDrafts = {};
let legacyMode=false, lastReadKey='', groupSeenId=Number(localStorage.getItem('taxi-group-seen')||0), legacyPin=sessionStorage.getItem('taxi-legacy-pin')||'', legacyName=localStorage.getItem('taxi-legacy-name')||'';
const LEGACY_DRIVERS=[['Serhat','Admin / Dispo',1],['Ilker','Wagen 1',0],['Faiz','Wagen 2',0],['Monika','Wagen 3',0],['Anna','Wagen 4',0],['Robert','Wagen 5',0],['Rifat','Wagen 5',0],['Ala','Wagen 6',0],['Necati Akbas','Wagen 7',0],['Georg','Wagen 8',0],['Mohammed','Wagen 9 · KTS/RE',0]].map((d,i)=>({id:i+1,name:d[0],vehicle:d[1],isAdmin:d[2],active:1,gender:'m',color:COLORS[i%COLORS.length],avatar:'car',pin:'gesetzt'}));
function legacyStore(k,v){const key='taxi-legacy-'+k;if(v===undefined){try{return JSON.parse(localStorage.getItem(key)||'null')}catch(e){return null}}localStorage.setItem(key,JSON.stringify(v));return v}
function legacyDrivers(){const ov=legacyStore('drivers')||{};return LEGACY_DRIVERS.map(d=>({...d,...(ov[d.id]||{})}))}
function legacyState(){const drivers=legacyDrivers();const me=drivers.find(d=>d.name===legacyName)||drivers[0];const local=legacyStore('state')||{};return {me,drivers,events:local.events||[],orders:local.orders||[],vacations:local.vacations||[],messages:local.messages||[],locations:local.locations||[],version:'3.0.0',apiVersion:2,legacy:true}}
function saveLegacy(mut){const st=legacyState();mut(st);legacyStore('state',{events:st.events,orders:st.orders,vacations:st.vacations,messages:st.messages,locations:st.locations});return st}

function requestId(){
  const a=new Uint8Array(16);
  if(window.crypto&&crypto.getRandomValues) crypto.getRandomValues(a); else for(let i=0;i<a.length;i++) a[i]=Math.floor(Math.random()*256);
  return 'req_'+Array.from(a,b=>b.toString(16).padStart(2,'0')).join('');
}
async function legacyFetch(payload){
  const res=await fetch(apiUrl,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(payload),redirect:'follow',cache:'no-store'});
  return JSON.parse(await res.text());
}
let backendTolerant=false; // Backend kennt activity/consentSave noch nicht (3.0.0): nie Fehler zeigen, nie blockieren
const TOLERANT_ACTIONS=['activity','consentSave'];
async function api(action, args = {}) {
  const tolerant=TOLERANT_ACTIONS.includes(action);
  if (!apiUrl){ if(tolerant) return {ok:true,queued:true,tolerant:true}; throw new Error('Backend-URL fehlt. Bitte zuerst Apps Script bereitstellen und URL eintragen.'); }
  const mutations=['shift','vacationCreate','vacationDecide','orderCreate','orderStatus','messageSend','messageRead','profileUpdate','driverSave'];
  const payload={action,args:{...args}};
  if(mutations.includes(action)&&!payload.args.requestId) payload.args.requestId=requestId();
  const timeout=action==='messageSend'?60000:25000;
  const ctrl=new AbortController(); const timer=setTimeout(()=>ctrl.abort(),timeout);
  let res;
  try{
    res=await fetch(apiUrl,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(payload),signal:ctrl.signal,redirect:'follow',cache:'no-store'});
  }catch(e){
    if(tolerant){ backendTolerant=true; return {ok:true,queued:true,tolerant:true}; }
    throw new Error(navigator.onLine===false?'Keine Internetverbindung. Bitte Verbindung prüfen und erneut versuchen.':'Verbindung zum Server nicht möglich. Internet prüfen und erneut versuchen.');
  }finally{clearTimeout(timer);}
  const text=await res.text().catch(()=>'');
  let data=null; try{data=JSON.parse(text);}catch(e){}
  if(!data||typeof data.ok!=='boolean'){ if(tolerant){ backendTolerant=true; return {ok:true,queued:true,tolerant:true}; } throw new Error('Backend ist noch nicht auf die Taxi-App-API bereitgestellt. Bitte Dispo informieren.'); }
  if(data.api==='API2' && !('result' in data)){
    legacyMode=true; backendVersion=data.version||'1.2'; lastSync=Date.now();
    if(action==='bootstrap') return {drivers:LEGACY_DRIVERS,needsSetup:false,canSetup:false,version:'3.0.0',apiVersion:2,legacy:true};
    if(action==='login'){
      const d=LEGACY_DRIVERS.find(x=>x.id===Number(args.driverId));
      const r=await legacyFetch({action:'login',name:d?d.name:'',pin:args.pin});
      if(!r.ok) return {ok:false,token:null,error:r.error||'PIN falsch.'};
      legacyName=d.name; legacyPin=String(args.pin); localStorage.setItem('taxi-legacy-name',legacyName); sessionStorage.setItem('taxi-legacy-pin',legacyPin);
      return {ok:true,token:'legacy',error:null};
    }
    if(action==='state') return legacyState();
    if(action==='logout'){legacyPin='';sessionStorage.removeItem('taxi-legacy-pin');return {ok:true}}
    if(action==='shift'){
      const label={start:'Schichtstart',end:'Schichtende'}[args.type];
      if(label) legacyFetch({action:'schicht',name:legacyName,pin:legacyPin,aktion:label}).catch(()=>{});
      saveLegacy(st=>st.events.push({id:Date.now(),driverId:st.me.id,type:args.type,at:Date.now()}));
      if(args.type==='pause'||args.type==='end') saveLegacy(st=>st.locations=st.locations.filter(l=>l.driverId!==st.me.id));
      return {ok:true};
    }
    if(action==='locationUpdate'){saveLegacy(st=>{st.locations=st.locations.filter(l=>l.driverId!==st.me.id);st.locations.push({driverId:st.me.id,lat:args.lat,lng:args.lng,accuracy:args.accuracy,speed:args.speed,heading:args.heading,updatedAt:Date.now()})});return {ok:true}}
    if(action==='locationStop'){saveLegacy(st=>st.locations=st.locations.filter(l=>l.driverId!==st.me.id));return {ok:true}}
    if(action==='messageSend'){
      const text=args.text||(args.scan?'Dokument-Scan':'Bild');
      legacyFetch({action:args.scan?'scan':'chat',name:legacyName,pin:legacyPin,text,code:text,typ:args.scan?'Dokument':'Chat'}).catch(()=>{});
      saveLegacy(st=>st.messages.push({id:Date.now(),driverId:args.group?0:(args.driverId||st.me.id),senderId:st.me.id,driverName:legacyName,direction:args.group?'gruppe':st.me.isAdmin?'von_dispo':'an_dispo',kind:args.scan?'scan':args.image?'bild':'text',text,imageUrl:args.image?'data:'+args.image.mimeType+';base64,'+args.image.dataBase64:null,readByAdmin:0,readByDriver:0,createdAt:Date.now()}));
      return {ok:true};
    }
    if(action==='messageRead') return {ok:true};
    if(action==='orderCreate'){saveLegacy(st=>st.orders.unshift({id:Date.now(),driverId:args.driverId,title:args.title||'Auftrag',details:args.details,pickupAt:args.pickupAt,fromPlace:args.fromPlace,toPlace:args.toPlace,status:'offen',createdAt:Date.now()}));return {ok:true}}
    if(action==='orderStatus'){saveLegacy(st=>{const o=st.orders.find(x=>x.id===args.id);if(o){if(args.status==='loeschen')st.orders=st.orders.filter(x=>x.id!==args.id);else o.status=args.status}});return {ok:true}}
    if(action==='vacationCreate'){saveLegacy(st=>st.vacations.unshift({id:Date.now(),driverId:st.me.id,driverName:st.me.name,fromDay:args.fromDay,toDay:args.toDay,kind:args.kind,status:'beantragt',note:args.note}));return {ok:true}}
    if(action==='vacationDecide'){saveLegacy(st=>{const v=st.vacations.find(x=>x.id===args.id);if(v){if(args.action==='loeschen')st.vacations=st.vacations.filter(x=>x.id!==args.id);else v.status=args.action}});return {ok:true}}
    if(action==='profileUpdate'){const ov=legacyStore('drivers')||{};const me=legacyState().me;ov[me.id]={...(ov[me.id]||{}),color:args.color,avatar:args.avatar};legacyStore('drivers',ov);return {ok:true}}
    if(action==='driverSave'){const ov=legacyStore('drivers')||{};const id=args.id||Math.max(...LEGACY_DRIVERS.map(d=>d.id))+1;ov[id]={...(ov[id]||{}),name:args.name,vehicle:args.vehicle,vehicleNumber:args.vehicleNumber,gender:args.gender,active:args.active,blitzer:args.blitzer?1:0,color:args.color||(ov[id]||{}).color,avatar:args.avatar||(ov[id]||{}).avatar};legacyStore('drivers',ov);return {ok:true}}
    if(action==='exportCsv'){const st=legacyState();const from=args.from||((args.month||'')+'-01'),to=args.to||'9999-12-31';const rows=[['Fahrer','Wagen','Datum','Ereignis','Zeit']];st.events.filter(e=>(args.driverId?e.driverId===Number(args.driverId):true)&&dayKey(e.at)>=from&&dayKey(e.at)<=to).forEach(e=>{const d=st.drivers.find(x=>x.id===e.driverId)||{};rows.push([d.name||e.driverId,d.vehicle||'',dayKey(e.at),{start:'Start',pause:'Pause',resume:'Weiter',end:'Ende'}[e.type]||e.type,fmtDateTime(e.at)])});return {csv:'\uFEFF'+rows.map(r=>r.map(c=>'"'+String(c).replace(/"/g,'""')+'"').join(';')).join('\n'),filename:'arbeitszeiten-'+from+'_'+to+'.csv'}}
    if(action==='exportCsv') return {csv:'\uFEFFFahrer;Datum;Ereignis\n',filename:'arbeitszeiten-'+args.month+'.csv'};
    return {ok:true};
  }
  if(data.version) backendVersion=data.version;
  const expected=(window.TAXI_APP_CONFIG&&window.TAXI_APP_CONFIG.API_VERSION)||2;
  if(data.apiVersion&&Number(data.apiVersion)!==Number(expected)) throw new Error('App und Backend passen nicht zusammen. Bitte App neu laden oder Dispo informieren.');
  if(!data.ok){ if(tolerant){ backendTolerant=true; return {ok:true,queued:true,tolerant:true}; } throw new Error(data.error || 'Serverfehler.'); }
  lastSync=Date.now();
  return data.result;
}
function validateBootstrap(data){
  if(!data||!Array.isArray(data.drivers)||typeof data.needsSetup!=='boolean') throw new Error('Backend-Antwort unvollständig. Bitte Dispo informieren.');
  return data;
}
function validateState(data){
  if(!data||!data.me||!Array.isArray(data.drivers)||!Array.isArray(data.events)||!Array.isArray(data.orders)||!Array.isArray(data.messages)||!Array.isArray(data.vacations)||!Array.isArray(data.locations)) throw new Error('Backend-Antwort unvollständig. Bitte Dispo informieren.');
  return data;
}
function dayKey(t){ return new Date(t).toLocaleDateString('en-CA',{timeZone:'Europe/Berlin'}); }
function fmtTime(t){ return new Date(t).toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Berlin'}); }
function fmtDateTime(t){ return new Date(t).toLocaleString('de-DE',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Berlin'}); }
function fmtDurSec(ms){ const s=Math.max(0,Math.floor(ms/1000)); return Math.floor(s/3600)+':'+String(Math.floor(s%3600/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0'); }
function fmtDur(ms){ const m=Math.max(0,Math.floor(ms/60000)); return Math.floor(m/60)+' Std. '+String(m%60).padStart(2,'0')+' Min.'; }
function statusOf(events, driverId){
  const mine=events.filter(e=>e.driverId===driverId).sort((a,b)=>a.at-b.at); const last=mine[mine.length-1];
  if(!last||last.type==='end') return {key:'off',label:'Nicht im Dienst',since:last?last.at:null};
  if(last.type==='pause') return {key:'pause',label:'Pause',since:last.at};
  return {key:'work',label:'Im Dienst',since:last.at};
}
function workedMs(events, driverId, fromMs, now){
  let total=0, since=null;
  for(const e of events.filter(x=>x.driverId===driverId).sort((a,b)=>a.at-b.at)){
    if((e.type==='start'||e.type==='resume')&&!since) since=e.at;
    if((e.type==='pause'||e.type==='end')&&since){ total+=Math.max(0,e.at-Math.max(since,fromMs)); since=null; }
  }
  if(since) total+=Math.max(0,now-Math.max(since,fromMs));
  return total;
}
function initials(name){ return String(name||'?').split(/\s+/).map(w=>w[0]||'').join('').slice(0,2).toUpperCase(); }
const AVATARS={car:'🚕',crown:'👑',star:'⭐',sun:'☀️',moon:'🌙',shield:'🛡️',zap:'⚡',flag:'🏁',compass:'🧭',anchor:'⚓',heart:'❤️',rocket:'🚀',gem:'💎',flame:'🔥'};
function avatar(d){const c=esc(d.color||'#f2b705');return `<span class="avatar avatar3d" style="background:radial-gradient(circle at 30% 25%,#ffffffcc,transparent 38%),linear-gradient(145deg,${c},#111827)" title="${esc(d.name||'')}">${AVATARS[d.avatar]||esc(initials(d.name))}<small>${esc(initials(d.name))}</small></span>`;}
function installHelp(appName){
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if(standalone) return '';
  return `<section class="card"><h2>„${esc(appName)}“ mit Taxi-Symbol installieren</h2>
  <p><b>iPhone:</b> Link in Safari öffnen → Teilen → <b>Zum Home-Bildschirm</b> → Name <b>${esc(appName)}</b> → Hinzufügen.</p>
  <p><b>Android:</b> Link in Chrome öffnen → Menü → <b>App installieren</b> oder <b>Zum Startbildschirm hinzufügen</b>.</p>
  <p class="muted">Gleicher Link für alle. Name und PIN entscheiden: Fahrer App oder Admin App. Updates kommen automatisch über Internet.</p></section>`;
}
async function loadAll(){
  error='';
  try{
    if(!apiUrl){ renderSetupUrl(); return; }
    boot = validateBootstrap(await api('bootstrap'));
    if(token==='legacy'&&!legacyPin){token='';localStorage.removeItem('taxi-token');}
    if(token){
      try{ state = validateState(await api('state',{token})); }
      catch(e){ token=''; localStorage.removeItem('taxi-token'); state=null; }
    }
    render();
  }catch(e){ error=e.message; render(); }
}
async function refresh(){const oldOrders=state?state.orders.filter(o=>o.status==='offen').length:0,oldMsgs=state?state.messages.length:0; if(token){ state=validateState(await api('state',{token})); } boot=validateBootstrap(await api('bootstrap')); if(state&&'Notification' in window&&Notification.permission==='granted'&&(state.orders.filter(o=>o.status==='offen').length>oldOrders||state.messages.length>oldMsgs)){try{new Notification('Taxi-Zentrum',{body:'Neuer Auftrag oder neue Nachricht in der Fahrer App.'})}catch(e){}} if(scanEditor)return; const ae=document.activeElement; if(ae&&(ae.tagName==='TEXTAREA'||ae.tagName==='INPUT')&&ae.value)return; const sc=document.querySelector('main.wrap'); const top=sc?sc.scrollTop:0; render(); const sc2=document.querySelector('main.wrap'); if(sc2)sc2.scrollTop=top; }
async function act(fn, okMsg){
  if(busy) return; busy=true; error=''; notice=''; render();
  try{ const r=await fn(); if(r&&r.ok===false) throw new Error(r.error||'Nicht möglich.'); if(okMsg) notice=okMsg; try{ await refresh(); }catch(e){} }
  catch(e){ error=e.message; }
  busy=false; render();
}
function renderSetupUrl(){
  $app.innerHTML = `<div class="wrap"><section class="card">
    <img class="logo" src="../icon-192.png" alt="Taxi"><h1>Fahrer App · Taxi-Zentrum</h1>
    <p>Die App ist bereit. Es fehlt nur die einmalige Verbindung zum Google-Apps-Script-Backend.</p>
    ${error?`<div class="error">${esc(error)}</div>`:''}
    <label class="label" for="apiUrl">Apps-Script Web-App-URL</label>
    <input class="input" id="apiUrl" placeholder="https://script.google.com/macros/s/.../exec" autocomplete="off">
    <p class="muted">Nur die öffentliche Web-App-URL. Kein Passwort, keine PIN, kein Schlüssel.</p>
    <button class="btn" style="width:100%" onclick="saveApiUrl()">Verbinden</button>
    ${installHelp('Fahrer App')}
  </section></div>`;
}
window.saveApiUrl = function(){
  const v=document.getElementById('apiUrl').value.trim();
  if(!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(v)){ error='Bitte die Apps-Script-URL mit /exec am Ende eintragen.'; renderSetupUrl(); return; }
  apiUrl=v; localStorage.setItem('taxi-api-url',v); loadAll();
};
function renderLogin(){
  const needsSetup = boot && boot.needsSetup;
  const drivers = boot ? boot.drivers : [];
  if(needsSetup && !selectedDriver) selectedDriver = (drivers.find(d=>d.isAdmin)||{}).id || null;
  const chosen = drivers.find(d=>d.id===selectedDriver);
  const maxPin = 8;
  const showDrivers = !needsSetup && (loginStep==='drivers' || !chosen);
  const pinBlock = `<div class="pin-head">${chosen?avatar(chosen):''}<div><h2>${needsSetup?'Admin einrichten':esc(chosen?chosen.name:'PIN')}</h2><p>${needsSetup?(setupStep?'Eigene Admin-PIN wählen (4–8 Ziffern)':'8-stelligen Einrichtungscode eingeben'):'PIN eingeben'}</p></div></div>
    <div class="pindots" aria-label="PIN">${pin?'●'.repeat(pin.length):'○ ○ ○ ○'}</div>
    <div class="pinpad">${[1,2,3,4,5,6,7,8,9].map(n=>`<button type="button" onclick="pinKey('${n}',${maxPin})">${n}</button>`).join('')}
      <button type="button" class="pin-side" onclick="pin='';render()">Löschen</button><button type="button" onclick="pinKey('0',${maxPin})">0</button>
      <button type="button" class="pin-side" aria-label="Letzte Ziffer löschen" onclick="pin=pin.slice(0,-1);render()">⌫</button></div>
    <button type="button" class="btn auth-primary" ${busy?'disabled':''} onclick="submitPin()">${needsSetup?(setupStep?'Admin-PIN speichern':'Weiter'):'Einloggen'}</button>
    ${!needsSetup?`<button type="button" class="auth-link" onclick="loginStep='drivers';pin='';error='';render()">Fahrer wechseln</button>`:''}`;
  const driverBlock = `<div class="auth-title"><h2>Wer fährt?</h2><p>Fahrer auswählen</p></div>
    <div class="drivergrid">${drivers.map(d=>`<button type="button" class="driver ${d.id===selectedDriver?'sel':''}" onclick="chooseDriver(${d.id})">${avatar(d)}<span><b>${esc(d.name)}</b><small>${esc(d.vehicle||'')}</small></span><i>${d.id===selectedDriver?'✓':''}</i></button>`).join('')}</div>
    <button type="button" class="btn auth-primary" ${chosen?'':'disabled'} onclick="loginStep='pin';pin='';error='';render()">Weiter</button>`;
  $app.innerHTML = `<main class="auth-screen">
    <header class="auth-brand"><img class="logo" src="../icon-192.png" alt="Taxi"><div><h1>${needsSetup?'Admin App':'Fahrer App'}</h1><p>Taxi-Zentrum</p></div></header>
    ${error?`<div class="error auth-error">${esc(error)}</div>`:''}${notice?`<div class="ok auth-error">${esc(notice)}</div>`:''}
    <section class="auth-panel ${showDrivers?'drivers-panel':'pin-panel'}">${showDrivers?driverBlock:pinBlock}</section>
  </main>`;
}
window.chooseDriver = id => { selectedDriver=id; pin=''; error=''; render(); };
window.loginStepTo = step => { loginStep=step; pin=''; error=''; render(); };
window.pinKey = (n,max) => { if(pin.length<max) pin+=n; render(); };
window.submitPin = async function(){
  if(busy) return; busy=true; error=''; render();
  try{
    if(boot.needsSetup && !setupStep){
      if(pin.length!==8) throw new Error('Einrichtungscode hat 8 Ziffern.');
      window._setupCode=pin; pin=''; setupStep=true;
    }else if(boot.needsSetup && setupStep){
      if(pin.length<4||pin.length>8) throw new Error('Admin-PIN hat 4–8 Ziffern.');
      const r=await api('setupAdmin',{code:window._setupCode,pin});
      if(!r.ok) throw new Error(r.error);
      token=r.token; localStorage.setItem('taxi-token',token); pin=''; setupStep=false;
      state=validateState(await api('state',{token}));
    }else{
      if(!selectedDriver) throw new Error('Bitte Namen wählen.');
      if(pin.length<4) throw new Error('Bitte PIN eingeben.');
      const r=await api('login',{driverId:selectedDriver,pin});
      if(!r.ok) throw new Error(r.error);
      token=r.token; localStorage.setItem('taxi-token',token); pin='';
      state=validateState(await api('state',{token}));
    }
  }catch(e){ error=e.message; }
  busy=false; render();
};
function captureDrafts(){
  document.querySelectorAll('input[id],textarea[id],select[id]').forEach(el=>{
    if(el.type!=='file') formDrafts[el.id]=el.value;
  });
}
function restoreDrafts(){
  Object.entries(formDrafts).forEach(([id,value])=>{
    const el=document.getElementById(id);
    if(el&&el.type!=='file'&&document.activeElement!==el) el.value=value;
  });
}
function clearDrafts(ids){ ids.forEach(id=>delete formDrafts[id]); }
function render(){
  const active=document.activeElement;
  const activeId=active&&active.id?active.id:'';
  const start=active&&typeof active.selectionStart==='number'?active.selectionStart:null;
  captureDrafts();
  renderNow();
  restoreDrafts();
  if(activeId){
    const el=document.getElementById(activeId);
    if(el&&(el.tagName==='TEXTAREA'||el.tagName==='INPUT')){ el.focus({preventScroll:true}); if(start!==null&&el.setSelectionRange) try{el.setSelectionRange(start,start);}catch(e){} }
  }
}
function renderNow(){
  if(!apiUrl){ renderSetupUrl(); return; }
  if(!boot){ $app.innerHTML=`<div class="wrap"><section class="card center"><img class="logo big" src="../icon-192.png" alt="Taxi"><h1>Fahrer App</h1><p class="muted">${error?esc(error):'Verbindung wird aufgebaut …'}</p>${error?'<button class="btn" onclick="loadAll()">Erneut versuchen</button>':'<div class="spinner"></div>'}</section></div>`; return; }
  if(!state){ renderLogin(); return; }
  const me=state.me, isAdmin=me.isAdmin===1, appName=isAdmin?'Admin App':'Fahrer App';
  document.title=appName+' · Taxi-Zentrum';
  const meta=document.querySelector('meta[name="apple-mobile-web-app-title"]'); if(meta) meta.content=appName;
  const unread=isAdmin?state.messages.filter(m=>m.direction==='an_dispo'&&!m.readByAdmin).length
    :state.messages.filter(m=>(m.direction==='von_dispo'&&!m.readByDriver)||(m.direction==='gruppe'&&Number(m.id)>groupSeenId&&Number(m.senderId)!==me.id)).length;
  const tabs=[['start','⌂ Start'],['karte','🗺 Karte'],['auftraege','🚕 Aufträge'],['kalender','🗓 Kalender'],['dispo','💬 Chat'],['admin','⚙ Admin'],['profil','👤 Profil']]
    .filter(t=>t[0]!=='admin'||isAdmin);
  let body='';
  if(tab==='start') body=startTab();
  else if(tab==='karte') body=mapTab();
  else if(tab==='auftraege') body=ordersTab();
  else if(tab==='kalender') body=calendarTab();
  else if(tab==='dispo') body=dispoTab();
  else if(tab==='admin'&&isAdmin) body=adminTab();
  else if(tab==='profil') body=profileTab(appName);
  $app.innerHTML=`<header class="top"><div class="topin"><img class="logo" src="../icon-192.png" alt="Taxi">
    <div><h1>${esc(appName)}</h1><div class="sub">${esc(me.name)} · ${esc(me.vehicle||'Taxi-Zentrum')}</div></div>
    <div class="spacer"></div><span class="conn ${navigator.onLine===false?'off':''}" title="${lastSync?'Zuletzt synchronisiert '+fmtTime(lastSync)+' Uhr':'Noch nicht synchronisiert'}">${navigator.onLine===false?'Offline':'Online'}</span><button class="btn ghost small" onclick="logout()">Abmelden</button></div></header>
    <main class="wrap">${legacyMode?'<div class="error">⚠️ Backend-Update ausstehend: Schicht, Chat, Aufträge und Standort sind noch nicht für alle Geräte gemeinsam. Bitte Dispo informieren.</div>':''}${error?`<div class="error">${esc(error)}</div>`:''}${notice?`<div class="ok">${esc(notice)}</div>`:''}${body}</main>
    <nav class="nav"><div class="navin" style="grid-template-columns:repeat(${tabs.length},1fr)">
    ${tabs.map(t=>`<button class="${tab===t[0]?'on':''}" onclick="goTab('${t[0]}')">${t[1]}${t[0]==='dispo'&&unread?` <span class="badge">${unread}</span>`:''}</button>`).join('')}
    </div></nav>`;
  syncLocation();
}
window.loadAll=loadAll;
window.goTab=t=>{tab=t;error='';notice='';render();window.scrollTo(0,0);};
window.logout=async()=>{ stopLocation(); try{await api('logout',{token});}catch(e){} token='';state=null;localStorage.removeItem('taxi-token');render();};

// ===== Hintergrund, Live-Aktivitäten, Freigabe (v3.1.1) =====
// Native Brücke: In einer späteren Capacitor-App (iOS/Android) docken hier
// Hintergrund-Standort + Push an, ohne Backend-Wechsel. In der Web-App ehrlich begrenzt.
window.TaxiNativeBridge = window.TaxiNativeBridge || {
  isNative: !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()),
  startBackgroundLocation: async function(){ return {ok:false, reason:'web'}; },
  stopBackgroundLocation: async function(){ return {ok:true}; }
};
let consentDraft = {location:0, notifications:0, battery:0};
let locPermission=''; // granted|denied|prompt|'' (Web kann 'Immer' nicht lesen; granted = erlaubt)
function platformName(){ const ua=navigator.userAgent||''; if(/iPhone|iPad|iPod/.test(ua)) return 'iPhone'; if(/Android/.test(ua)) return 'Android'; return 'Computer'; }
function myConsent(){ return (state && state.consents || []).find(c=>c.driverId===state.me.id) || null; }
function localConsent(){ try{return JSON.parse(localStorage.getItem('taxi-consent')||'null')||null;}catch(e){return null;} }
function saveLocalConsent(payload){ const v={...payload,location:1,at:Date.now()}; try{localStorage.setItem('taxi-consent',JSON.stringify(v));}catch(e){} consentDraft.location=1; return v; }
function consentGranted(){ const l=localConsent(); if(l&&l.location) return true; const c=myConsent(); if(c&&c.granted) return true; return locPermission==='granted'&&!!l; }
async function checkLocPermission(){ try{ if(navigator.permissions&&navigator.permissions.query){ const st=await navigator.permissions.query({name:'geolocation'}); const upd=()=>{ const old=locPermission; locPermission=st.state; if(st.state==='granted') consentDraft.location=1; if(old!==locPermission&&state) render(); }; upd(); st.onchange=upd; } }catch(e){} }
function queueActivity(type, detail){
  try{ const q=JSON.parse(localStorage.getItem('taxi-activity-queue')||'[]');
    q.push({type, detail:detail||'', at:Date.now()}); localStorage.setItem('taxi-activity-queue', JSON.stringify(q.slice(-200))); }catch(e){}
}
async function sendActivity(type, detail){
  if(!token || legacyMode || backendTolerant){ queueActivity(type, detail); return; }
  try{ const r=await api('activity',{token,type,detail:detail||''}); if(r&&r.queued) queueActivity(type, detail); }
  catch(e){ queueActivity(type, detail); }
}
async function flushActivityQueue(){
  if(!token || legacyMode || navigator.onLine===false) return;
  backendTolerant=false; // einmal pro Sichtbar/Online erneut versuchen
  let q=[]; try{ q=JSON.parse(localStorage.getItem('taxi-activity-queue')||'[]'); }catch(e){}
  if(!q.length) return;
  const rest=[]; let blocked=false;
  for(const item of q){
    if(blocked){ rest.push(item); continue; }
    try{ const r=await api('activity',{token,type:item.type,detail:(item.detail||'')+' (nachgesendet '+fmtDateTime(item.at)+')'});
      if(r&&r.queued){ rest.push(item); blocked=true; } else backendTolerant=false; }
    catch(e){ rest.push(item); blocked=true; }
  }
  try{ localStorage.setItem('taxi-activity-queue', JSON.stringify(rest)); }catch(e){}
}
function consentCard(){
  const c=myConsent(), lc=localConsent(), granted=consentGranted(), plat=platformName();
  const grantedAt=(lc&&lc.at)||(c&&c.at)||0;
  const locOk=!!(consentDraft.location||granted||locPermission==='granted'||locStatus==='aktiv');
  if(state.me.isAdmin) return '';
  const steps = plat==='iPhone'
    ? 'iPhone: Einstellungen → Datenschutz & Sicherheit → Ortungsdienste → Fahrer App/Safari → <b>Immer</b> + <b>Genauer Standort an</b>. Dann Einstellungen → Mitteilungen → Fahrer App → erlauben.'
    : plat==='Android'
    ? 'Android: Einstellungen → Apps → Fahrer App/Chrome → Berechtigungen → Standort → <b>Immer erlauben</b>. Dann Akku → <b>Ohne Einschränkung</b> (Akku-Optimierung aus) und Mitteilungen erlauben.'
    : 'Am Computer: Standort und Mitteilungen im Browser erlauben.';
  return `<section class="card"><h2>✅ Freigabe vor Schichtstart</h2>
  <p>${granted?'<b style="color:#067647">Freigabe erteilt</b>'+(grantedAt?' am '+fmtDateTime(grantedAt)+' Uhr':''):'<b style="color:#b42318">Freigabe fehlt</b> – bitte Standort erlauben und unten bestätigen. Schichtstart bleibt trotzdem möglich.'}</p>
  <p class="muted">Verfolgung nur während der Schicht. Bei Pause/Schichtende stoppt der Standort sofort. Arbeitszeit läuft auf dem Server weiter, auch wenn die App im Hintergrund ist.</p>
  <p>${steps}</p>
  <div class="grid">
    <button class="btn dark" onclick="consentLocation()">1. Standort erlauben</button>
    <button class="btn ghost" onclick="consentNotifications()">2. Mitteilungen erlauben</button>
  </div>
  <label class="row" style="gap:10px;margin:14px 0"><input type="checkbox" id="consentBattery" ${consentDraft.battery?'checked':''} onchange="consentDraft.battery=this.checked?1:0">
    <span>3. Akku ohne Einschränkung eingestellt (Android) / App wird nicht weggewischt</span></label>
  <button class="btn" style="width:100%" onclick="saveConsent()">4. Freigabe erteilen &amp; speichern</button>
  <p class="muted">Standort: <b>${locOk?'erteilt':'offen'}</b> · Mitteilungen: <b>${consentDraft.notifications||(lc&&lc.notifications)||(c&&c.notifications)?'erteilt':'offen'}</b> · Akku: <b>${consentDraft.battery||(lc&&lc.battery)||(c&&c.battery)?'bestätigt':'offen'}</b></p></section>`;
}
window.consentLocation=function(){
  error='';
  const ok=()=>{ consentDraft.location=1; locPermission='granted'; saveLocalConsent({notifications:consentDraft.notifications,battery:consentDraft.battery,platform:platformName()}); notice='Standort erlaubt. Freigabe erteilt – Schicht kann starten.'; render(); };
  if(!navigator.geolocation){ error='Standort auf diesem Gerät nicht verfügbar.'; render(); return; }
  checkLocPermission().then(()=>{
    if(locPermission==='granted'){ ok(); return; }
    navigator.geolocation.getCurrentPosition(ok,
      err=>{
        if(err&&err.code===1&&locPermission!=='granted'){ consentDraft.location=0; locPermission='denied'; error='Standort nicht erlaubt. Bitte in den Handy-Einstellungen „Immer“ + „Genauer Standort“ erlauben, dann hier erneut tippen.'; render(); return; }
        // Zeitüberschreitung / kein Signal ist KEINE Ablehnung: Erlaubnis gilt, Position kommt in der Schicht.
        if(locPermission==='granted'||consentGranted()){ ok(); return; }
        consentDraft.location=1; saveLocalConsent({notifications:consentDraft.notifications,battery:consentDraft.battery,platform:platformName()});
        notice='Standort-Freigabe bestätigt. Position wird beim Schichtstart ermittelt.'; render();
      },
      {enableHighAccuracy:true,timeout:10000,maximumAge:60000});
  });
};
window.consentNotifications=async function(){
  if(!('Notification' in window)){ consentDraft.notifications=0; error='Mitteilungen auf diesem Gerät nicht verfügbar.'; render(); return; }
  const p=await Notification.requestPermission();
  consentDraft.notifications = p==='granted'?1:0;
  notice = p==='granted'?'Mitteilungen erlaubt.':'Mitteilungen nicht erlaubt.';
  render();
};
window.saveConsent=async function(){
  error='';
  if(!consentDraft.location && !consentGranted() && locPermission!=='granted' && locStatus!=='aktiv'){
    // Einmal Standort anfragen; bei Erlaubnis danach direkt speichern.
    window.consentLocation(); return;
  }
  const payload={location:1, notifications:consentDraft.notifications, battery:consentDraft.battery, platform:platformName()};
  saveLocalConsent(payload);
  notice='Freigabe erteilt. Schicht kann starten.';
  render();
  // Server-Bestätigung nur im Hintergrund; altes Backend darf nie Fehler zeigen/blockieren.
  api('consentSave',{token,...payload}).then(r=>{ if(r&&r.queued) queueActivity('freigabe','Freigabe lokal erteilt, Server-Nachsendung offen'); }).catch(()=>queueActivity('freigabe','Freigabe lokal erteilt, Server-Nachsendung offen'));
};
function activityLabel(t){ return {login:'Login',logout:'Abgemeldet',schicht_start:'Schicht gestartet',schicht_pause:'Pause begonnen',schicht_resume:'Pause beendet',schicht_end:'Schicht beendet',standort:'Standort',hintergrund:'App in Hintergrund',vordergrund:'App in Vordergrund',verbindung_weg:'Verbindung verloren',verbindung_da:'Verbindung wieder da',heartbeat:'Aktiv (Heartbeat)',app_geoeffnet:'App geöffnet',freigabe:'Freigabe'}[t]||t; }
function lastSeenText(driverId){
  const acts=(state.activities||[]).filter(a=>a.driverId===driverId);
  const loc=(state.locations||[]).find(l=>l.driverId===driverId);
  const last=Math.max(acts.length?acts[0].at:0, loc?loc.updatedAt:0);
  if(!last) return 'noch nicht gesehen';
  const sec=Math.max(0,Math.round((Date.now()-last)/1000));
  return sec<90?'zuletzt gesehen vor '+sec+' Sek.':'zuletzt gesehen '+fmtDateTime(last)+' Uhr';
}

function startTab(){
  const me=state.me, now=Date.now(), st=statusOf(state.events,me.id);
  const todayStart=new Date(dayKey(now)+'T00:00:00').getTime();
  const today=workedMs(state.events,me.id,todayStart,now);
  const week=workedMs(state.events,me.id,now-7*86400000,now);
  const monthStart=new Date(dayKey(now).slice(0,8)+'01T00:00:00').getTime();
  const month=workedMs(state.events,me.id,monthStart,now);
  const todayEvents=state.events.filter(e=>e.driverId===me.id&&dayKey(e.at)===dayKey(now));
  const labels={start:'Schicht gestartet',pause:'Pause begonnen',resume:'Pause beendet',end:'Schicht beendet'};
  const next=state.orders.filter(o=>['offen','angenommen','unterwegs','angekommen','aufgenommen'].includes(o.status)).sort((a,b)=>String(a.pickupAt||'9999').localeCompare(String(b.pickupAt||'9999'))).slice(0,3);
  return `<section class="card hero"><div class="sub">${esc(st.label)}${st.since?' seit '+fmtTime(st.since)+' Uhr':''}</div>
    <div class="bigtime" id="liveTimer">${fmtDurSec(today)}</div><div>Heute gearbeitet · Sekunden laufen live</div>
    <p>Live-Standort: <b>${st.key==='work'?esc(locStatus):'aus'}</b>${st.key==='work'?' · nur während der Schicht, App offen lassen':''}</p>
    <div class="grid">
    ${st.key==='off'?`<button class="btn" ${busy?'disabled':''} onclick="shift('start')">▶ Schicht starten</button>`:''}
    ${st.key==='work'?`<button class="btn white" ${busy?'disabled':''} onclick="shift('pause')">⏸ Pause</button><button class="btn red" ${busy?'disabled':''} onclick="shift('end')">■ Schichtende</button>`:''}
    ${st.key==='pause'?`<button class="btn green" ${busy?'disabled':''} onclick="shift('resume')">▶ Weiter</button><button class="btn red" ${busy?'disabled':''} onclick="shift('end')">■ Schichtende</button>`:''}
    </div></section>
    ${consentCard()}
    <section class="card"><div class="grid3"><div><b>${fmtDur(today)}</b><br><span class="muted">Heute</span></div>
    <div><b>${fmtDur(week)}</b><br><span class="muted">7 Tage</span></div><div><b>${fmtDur(month)}</b><br><span class="muted">Monat</span></div></div></section>
    <section class="tiles" aria-label="Schnellbereiche">
      <button onclick="goTab('auftraege')"><span>🚕</span><b>Aufträge</b><small>${next.length} offen</small></button>
      <button onclick="goTab('kalender')"><span>🗓️</span><b>Kalender</b><small>Urlaub & Ferien</small></button>
      <button onclick="goTab('dispo')"><span>💬</span><b>Dispo</b><small>Chat & Scan</small></button>
      <button onclick="goTab('karte')"><span>🗺️</span><b>Live-Karte</b><small>Fahrer · Verkehr · Navigation</small></button>
    </section>
    <section class="card"><h2>Heute gestempelt</h2>${todayEvents.length?todayEvents.map(e=>`<div class="row between"><span>${esc(labels[e.type])}</span><b>${fmtTime(e.at)} Uhr</b></div>`).join(''):'<p class="muted">Noch nichts gestempelt.</p>'}</section>
    <section class="card"><div class="row between"><h2>Nächste Aufträge</h2><button class="btn ghost small" onclick="goTab('auftraege')">Alle</button></div>
    ${next.length?next.map(orderCard).join(''):'<p class="muted">Keine offenen Aufträge.</p>'}</section>`;
}
window.shift=type=>{if(type==='end'&&!confirm('Schicht wirklich beenden? Live-Standort geht aus.'))return;
  return act(async()=>{ try{ return await api('shift',{token,type}); }
    catch(e){ if(type==='start'&&/FREIGABE/i.test(e.message||'')){ const payload={location:1,notifications:consentDraft.notifications,battery:consentDraft.battery,platform:platformName()}; saveLocalConsent(payload); await api('consentSave',{token,...payload}); return api('shift',{token,type}); } throw e; } },
  type==='end'?'Schicht beendet. Live-Standort ist aus.':type==='start'?'Schicht gestartet.':'Gespeichert.');};
function orderCard(o){
  const driver=state.drivers.find(d=>d.id===o.driverId);
  const badge=o.status==='offen'?'':['angenommen','unterwegs','angekommen','aufgenommen'].includes(o.status)?'green':'gray';
  const statusLabel={offen:'offen',angenommen:'angenommen',unterwegs:'unterwegs',angekommen:'angekommen',aufgenommen:'Kunde aufgenommen',erledigt:'erledigt',abgesagt:'abgesagt'}[o.status]||o.status;
  return `<article class="card"><div class="row between"><h3 style="margin:0">${esc(o.title)}</h3><span class="pill ${badge}">${esc(statusLabel)}</span></div>
  <p class="muted">${driver?esc(driver.name):'Alle Fahrer'}${o.pickupAt&&!isNaN(new Date(o.pickupAt))?' · '+esc(fmtDateTime(new Date(o.pickupAt).getTime())):''}</p>
  ${o.fromPlace||o.toPlace?`<p><b>${esc(o.fromPlace||'')}</b> → <b>${esc(o.toPlace||'')}</b></p>`:''}
  ${o.details?`<p>${esc(o.details)}</p>`:''}
  <div class="row" style="flex-wrap:wrap">
  ${o.status==='offen'?`<button class="btn green small" onclick="orderStatus(${o.id},'angenommen')">Annehmen</button>`:''}
  ${o.status==='angenommen'?`<button class="btn dark small" onclick="orderStatus(${o.id},'unterwegs')">Unterwegs</button>`:''}
  ${o.status==='unterwegs'?`<button class="btn dark small" onclick="orderStatus(${o.id},'angekommen')">Angekommen</button>`:''}
  ${o.status==='angekommen'?`<button class="btn dark small" onclick="orderStatus(${o.id},'aufgenommen')">Kunde aufgenommen</button>`:''}
  ${o.status==='aufgenommen'?`<button class="btn dark small" onclick="orderStatus(${o.id},'erledigt')">Erledigt</button>`:''}
  ${['offen','angenommen','unterwegs','angekommen'].includes(o.status)?`<button class="btn ghost small" onclick="orderStatus(${o.id},'abgesagt')">Absagen</button>`:''}
  ${o.toPlace?`<a class="btn dark small" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(o.toPlace)}&travelmode=driving">🧭 Google Navigation</a>`:''}${o.fromPlace?`<a class="btn ghost small" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(o.fromPlace)}&travelmode=driving">Abholung</a>`:''}${state.me.isAdmin?`<button class="btn ghost small" onclick="orderStatus(${o.id},'loeschen')">Löschen</button>`:''}
  </div></article>`;
}
window.orderStatus=(id,status)=>act(()=>api('orderStatus',{token,id,status}),'Auftrag aktualisiert.');
function ordersTab(){
  const open=state.orders.filter(o=>['offen','angenommen','unterwegs','angekommen','aufgenommen'].includes(o.status));
  const done=state.orders.filter(o=>o.status==='erledigt'||o.status==='abgesagt');
  return `<h2>Aufträge der Dispo</h2>
  ${state.me.isAdmin?`<section class="card"><h3>Neuer Auftrag</h3>
    <label class="label">Titel</label><input class="input" id="oTitle" placeholder="z. B. Krankenfahrt">
    <label class="label">Fahrer</label><select class="input" id="oDriver"><option value="">Alle Fahrer</option>
    ${state.drivers.filter(d=>d.active).map(d=>`<option value="${d.id}">${esc(d.name)} · ${esc(d.vehicle||'')}</option>`).join('')}</select>
    <label class="label">Abholzeit</label><input class="input" id="oPickup" type="datetime-local">
    <label class="label">Von</label><input class="input" id="oFrom"><label class="label">Nach</label><input class="input" id="oTo">
    <label class="label">Details</label><textarea class="input" id="oDetails" rows="3"></textarea>
    <button class="btn dark" style="width:100%;margin-top:14px" onclick="createOrder()">Auftrag senden</button></section>`:''}
  ${open.length?open.map(orderCard).join(''):'<section class="card">Keine offenen Aufträge.</section>'}
  ${done.length?`<h3>Erledigt / abgesagt</h3>${done.map(orderCard).join('')}`:''}`;
}
window.createOrder=()=>{if(!document.getElementById('oTitle').value.trim()){error='Bitte Titel/Kunde eintragen.';render();return}clearDrafts(['oTitle','oDriver','oPickup','oFrom','oTo','oDetails']);return act(()=>api('orderCreate',{token,
  driverId:document.getElementById('oDriver').value?Number(document.getElementById('oDriver').value):null,
  title:document.getElementById('oTitle').value,pickupAt:document.getElementById('oPickup').value,
  fromPlace:document.getElementById('oFrom').value,toPlace:document.getElementById('oTo').value,
  details:document.getElementById('oDetails').value}),'Auftrag gesendet.');};
function monthShiftRows(y,m){const labels={start:'Start',pause:'Pause',resume:'Weiter',end:'Ende'};const ev=state.events.filter(e=>e.driverId===state.me.id&&dayKey(e.at).startsWith(y+'-'+String(m+1).padStart(2,'0')));if(!ev.length)return '<p class="muted">Keine Schichten in diesem Monat.</p>';const by={};ev.forEach(e=>{(by[dayKey(e.at)]=by[dayKey(e.at)]||[]).push(e)});return '<table><tr><th>Tag</th><th>Zeiten</th><th>Arbeitszeit</th></tr>'+Object.keys(by).sort().map(day=>`<tr><td><b>${day.slice(8)}.${day.slice(5,7)}.</b></td><td>${by[day].map(e=>labels[e.type]+' '+fmtTime(e.at)).join(' · ')}</td><td>${fmtDur(workedMs(state.events,state.me.id,new Date(day+'T00:00:00').getTime(),Math.min(Date.now(),new Date(day+'T23:59:59').getTime())))}</td></tr>`).join('')+'</table>'}
window.exportOwn=async function(range){const now=new Date();let from,to=dayKey(Date.now());if(range==='month'){from=calCursor.y+'-'+String(calCursor.m+1).padStart(2,'0')+'-01';to=dayKey(new Date(calCursor.y,calCursor.m+1,0).getTime())}else{const d=new Date(now);d.setFullYear(d.getFullYear()-(range==='2years'?2:1));from=dayKey(d.getTime())}try{const r=await api('exportCsv',{token,driverId:state.me.id,from,to,month:from.slice(0,7)});const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([r.csv],{type:'text/csv;charset=utf-8'}));a.download=r.filename;a.click()}catch(e){error=e.message;render()}};
window.printMonth=function(){const w=window.open('','_blank');if(!w){alert('Pop-up erlauben oder CSV exportieren.');return}w.document.write('<title>Schichten '+esc(state.me.name)+'</title><style>body{font-family:Arial;padding:24px}table{width:100%;border-collapse:collapse}td,th{border:1px solid #ccc;padding:8px;text-align:left}</style><h1>Taxi-Zentrum · Schichten</h1><p>'+esc(state.me.name)+' · '+esc(state.me.vehicle||'')+'</p>'+monthShiftRows(calCursor.y,calCursor.m));w.document.close();w.focus();w.print()};
function calendarTab(){
  const now=new Date(); if(!calCursor) calCursor={y:now.getFullYear(),m:now.getMonth()};
  const first=new Date(calCursor.y,calCursor.m,1), offset=(first.getDay()+6)%7;
  const days=new Date(calCursor.y,calCursor.m+1,0).getDate();
  const monthName=first.toLocaleDateString('de-DE',{month:'long',year:'numeric'});
  const vacOn=day=>state.vacations.filter(v=>v.fromDay<=day&&v.toDay>=day&&v.status!=='abgelehnt');
  let cells=['Mo','Di','Mi','Do','Fr','Sa','So'].map(d=>`<div class="head">${d}</div>`).join('');
  for(let i=0;i<offset;i++) cells+='<div></div>';
  for(let i=1;i<=days;i++){
    const day=`${calCursor.y}-${String(calCursor.m+1).padStart(2,'0')}-${String(i).padStart(2,'0')}`;
    const vacs=vacOn(day);
    const worked=workedMs(state.events,state.me.id,new Date(day+'T00:00:00').getTime(),Math.min(Date.now(),new Date(day+'T23:59:59').getTime()));cells+=`<button class="${vacs.length?'vac':''} ${day===dayKey(Date.now())?'today':''} ${worked?'worked':''}" title="${esc(vacs.map(v=>v.driverName+' '+KIND[v.kind]).join(', '))}"><b>${i}</b>${worked?`<br><small>● ${fmtDur(worked)}</small>`:''}${vacs.length?`<br><small>${esc(vacs.map(v=>v.driverName).join(', '))}</small>`:''}</button>`;
  }
  return `<h2>Kalender · Urlaub & Ferien</h2><section class="card">
    <div class="row between"><button class="btn ghost small" onclick="moveCal(-1)">‹</button><b>${esc(monthName)}</b><button class="btn ghost small" onclick="moveCal(1)">›</button></div>
    <div class="cal" style="margin-top:12px">${cells}</div></section>
    <section class="card"><h3>Meine Schichten · ${esc(monthName)}</h3>${monthShiftRows(calCursor.y,calCursor.m)}
    <p><b>Monat gesamt: ${fmtDur(workedMs(state.events,state.me.id,new Date(calCursor.y,calCursor.m,1).getTime(),Math.min(Date.now(),new Date(calCursor.y,calCursor.m+1,1).getTime())))}</b> inkl. Pausenübersicht oben.</p>
    <div class="grid"><button class="btn dark" onclick="exportOwn('month')">Monat CSV</button><button class="btn ghost" onclick="printMonth()">Monat drucken / PDF</button>
    <button class="btn ghost" onclick="exportOwn('2years')">2 Jahre CSV</button><button class="btn ghost" onclick="exportOwn('year')">1 Jahr CSV</button></div>
    <p class="muted">Export max. 2 Jahre. Drucken öffnet die Druckansicht des Handys/PC (als PDF speichern möglich).</p></section>
    <section class="card"><h3>Urlaub / Ferien beantragen</h3>
    <label class="label">Von</label><input class="input" id="vFrom" type="date" value="${dayKey(Date.now())}">
    <label class="label">Bis</label><input class="input" id="vTo" type="date" value="${dayKey(Date.now())}">
    <label class="label">Art</label><select class="input" id="vKind">${Object.keys(KIND).map(k=>`<option value="${k}">${KIND[k]}</option>`).join('')}</select>
    <label class="label">Notiz</label><input class="input" id="vNote">
    <button class="btn" style="width:100%;margin-top:14px" onclick="createVacation()">Antrag an Dispo senden</button></section>
    <h3>${state.me.isAdmin?'Alle Anträge':'Meine Anträge'}</h3>
    ${state.vacations.length?state.vacations.map(v=>`<section class="card"><div class="row between"><b>${esc(v.driverName)} · ${esc(KIND[v.kind]||v.kind)}</b><span class="pill ${v.status==='genehmigt'?'green':v.status==='abgelehnt'?'red':''}">${esc(v.status)}</span></div>
      <p>${esc(v.fromDay)} bis ${esc(v.toDay)}${v.note?' · '+esc(v.note):''}</p><div class="row">
      ${state.me.isAdmin&&v.status==='beantragt'?`<button class="btn green small" onclick="decideVacation(${v.id},'genehmigt')">Genehmigen</button><button class="btn red small" onclick="decideVacation(${v.id},'abgelehnt')">Ablehnen</button>`:''}
      ${state.me.isAdmin||v.driverId===state.me.id?`<button class="btn ghost small" onclick="decideVacation(${v.id},'loeschen')">Löschen</button>`:''}</div></section>`).join(''):'<section class="card">Keine Anträge.</section>'}`;
}
window.moveCal=d=>{calCursor.m+=d;if(calCursor.m<0){calCursor.m=11;calCursor.y--;}if(calCursor.m>11){calCursor.m=0;calCursor.y++;}render();};
window.createVacation=()=>{const f=document.getElementById('vFrom').value,t=document.getElementById('vTo').value;if(!f||!t||t<f){error='Bitte Von/Bis prüfen.';render();return}clearDrafts(['vFrom','vTo','vKind','vNote']);return act(()=>api('vacationCreate',{token,fromDay:document.getElementById('vFrom').value,
  toDay:document.getElementById('vTo').value,kind:document.getElementById('vKind').value,note:document.getElementById('vNote').value}),'Antrag gesendet.');};
window.decideVacation=(id,action)=>act(()=>api('vacationDecide',{token,id,action}),'Gespeichert.');
function dispoTab(){
  const isAdmin=state.me.isAdmin===1;
  const modeBar=`<div class="segmented"><button class="${chatMode==='dispo'?'on':''}" onclick="chatMode='dispo';render()">Dispo</button><button class="${chatMode==='gruppe'?'on':''}" onclick="chatMode='gruppe';chatDriver=null;render()">👥 Gruppenchat</button></div>`;
  if(chatMode==='gruppe') return modeBar+chatView(0,true);
  if(isAdmin&&!chatDriver){
    return modeBar+`<h2>Nachrichten der Fahrer</h2>${state.drivers.filter(d=>d.active&&!d.isAdmin).map(d=>{
      const mine=state.messages.filter(m=>m.driverId===d.id), last=mine[mine.length-1];
      const unread=mine.filter(m=>m.direction==='an_dispo'&&!m.readByAdmin).length;
      return `<button class="driver" style="width:100%;margin:8px 0" onclick="openChat(${d.id})">${avatar(d)}<span>${esc(d.name)}<br><small class="muted">${last?esc(last.text||'Bild'):'Keine Nachrichten'}</small></span><span class="spacer"></span>${unread?`<span class="badge">${unread}</span>`:''}</button>`;
    }).join('')}`;
  }
  return modeBar+chatView(isAdmin?chatDriver:state.me.id,false);
}
function chatView(target,group){
  const isAdmin=state.me.isAdmin===1;
  const partner=state.drivers.find(d=>d.id===target);
  const msgs=group?state.messages.filter(m=>m.direction==='gruppe'||Number(m.driverId)===0):state.messages.filter(m=>m.driverId===target&&m.direction!=='gruppe');
  if(group){const mx=Math.max(0,...msgs.map(m=>Number(m.id)||0));if(mx>groupSeenId){groupSeenId=mx;localStorage.setItem('taxi-group-seen',String(mx))}}
  const rk=(group?'g':target)+':'+msgs.length;if(!group&&rk!==lastReadKey){lastReadKey=rk;setTimeout(()=>{api('messageRead',{token,driverId:isAdmin?target:undefined}).catch(()=>{});},300);}
  return `${isAdmin&&!group?`<button class="btn ghost small" onclick="chatDriver=null;render()">‹ Fahrerliste</button>`:''}
  <h2>${group?'Gruppenchat · alle Fahrer + Admin':isAdmin?'Chat mit '+esc(partner?partner.name:''):'Nachricht an die Dispo'}</h2>
  <section class="card">${msgs.length?msgs.map(m=>{
    const mine=group?Number(m.senderId)===state.me.id||m.driverName===state.me.name:isAdmin?m.direction==='von_dispo':m.direction==='an_dispo';
    return `<div class="msg ${mine?'mine':''}">${m.kind==='scan'?'<span class="pill">Dokument-Scan</span>':m.kind==='bild'?'<span class="pill gray">Bild</span>':''}${m.imageUrl&&/^(data:image\/|https:\/\/)/.test(m.imageUrl)?`<img src="${esc(m.imageUrl)}" alt="Gesendetes Bild">`:''}${group?'<b>'+esc(m.driverName||'Fahrer')+'</b><br>':''}${esc(m.text)}<div class="muted" style="font-size:12px;margin-top:5px">${fmtDateTime(m.createdAt)}</div></div>`;
  }).join(''):'<p class="muted">Noch keine Nachrichten.</p>'}
  ${pendingImage?`<div class="ok">Bild bereit: ${pendingImage.scan?'Dokument-Scan (gerade gezogen)':'Foto'}<br>${pendingImage.pdfUrl?`<a class="btn dark small" href="${pendingImage.pdfUrl}" download="dokument-scan.pdf">PDF herunterladen</a><br>`:''}<img src="${pendingImage.previewUrl}" style="max-width:100%;border-radius:14px;margin-top:8px"><br><button class="btn ghost small" onclick="pendingImage=null;render()">Bild verwerfen</button></div>`:''}
  <div class="grid" style="margin:12px 0">
    <button class="btn ghost" onclick="document.getElementById('scanFile').click()">📷 Dokument scannen</button>
    <button class="btn ghost" onclick="document.getElementById('galleryFile').click()">🖼 Bild aus Galerie</button>
  </div>
  <input id="scanFile" type="file" accept="image/*" capture="environment" hidden onchange="chooseImage(this,true)">
  <input id="galleryFile" type="file" accept="image/*" hidden onchange="chooseImage(this,false)">
  <div class="quicktexts">${['Bin unterwegs.','Bin angekommen.','Kunde aufgenommen.','Bitte Rückruf.'].map(t=>`<button class="btn ghost small" onclick="quickText('${t}')">${t}</button>`).join('')}</div>
  <label class="label">Nachricht</label><textarea class="input" id="msgText" rows="3" placeholder="${group?'Nachricht an alle …':'Text an die Dispo …'}"></textarea>
  <button class="btn" style="width:100%;margin-top:12px" ${busy?'disabled':''} onclick="sendMessage()">Senden</button></section>`;
}
window.openChat=id=>{chatDriver=id;render();};
window.quickText=t=>{const el=document.getElementById('msgText'); if(el){el.value=t; formDrafts.msgText=t; el.focus();}};
window.chooseImage=async function(input,scan){
  const file=input.files&&input.files[0]; if(!file)return;
  try{ pendingImage=await prepareImage(file,scan); error=''; }catch(e){ error='Bild konnte nicht vorbereitet werden.'; }
  render();
};
async function prepareImage(file,scan){
  const url=URL.createObjectURL(file);
  const img=await new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=reject;i.src=url;});
  if(!scan){const max=1600,scale=Math.min(1,max/Math.max(img.naturalWidth,img.naturalHeight));const c=document.createElement('canvas');c.width=Math.round(img.naturalWidth*scale);c.height=Math.round(img.naturalHeight*scale);c.getContext('2d').drawImage(img,0,0,c.width,c.height);return canvasImage(c,false);}
  scanEditor={img,corners:detectCorners(img)}; renderScanner(); return new Promise(resolve=>{scanEditor.resolve=resolve;});
}
function canvasImage(canvas,scan){return new Promise(resolve=>canvas.toBlob(async blob=>{const r=new FileReader();r.onload=()=>resolve({dataBase64:String(r.result).split(',')[1],mimeType:'image/jpeg',previewUrl:r.result,scan,pdfUrl:scan?makePdfUrl(canvas):null});r.readAsDataURL(blob);},'image/jpeg',0.88));}
function detectCorners(img){const w=320,h=Math.max(1,Math.round(320*img.naturalHeight/img.naturalWidth));const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d');x.drawImage(img,0,0,w,h);const d=x.getImageData(0,0,w,h).data;let pts=[];for(let j=0;j<h;j+=2)for(let i=0;i<w;i+=2){const p=(j*w+i)*4,g=(d[p]+d[p+1]+d[p+2])/3;if(g<185)pts.push([i/w,j/h]);}if(pts.length<80)return [[.06,.06],[.94,.06],[.94,.94],[.06,.94]];
 const pick=f=>pts.reduce((a,p)=>f(p)<f(a)?p:a,pts[0]);return [pick(p=>p[0]+p[1]),pick(p=>p[1]-p[0]),pick(p=>-(p[0]+p[1])),pick(p=>p[0]-p[1])].map(p=>[Math.min(.98,Math.max(.02,p[0])),Math.min(.98,Math.max(.02,p[1]))]);}
function renderScanner(){const e=scanEditor;if(!e)return;$app.innerHTML=`<main class="scanner"><h2>Dokumentenscanner</h2><p>Ecken auf die Dokumentkanten ziehen. Dann gerade ziehen + Kontrast.</p><div class="scan-stage" id="scanStage"><img src="${e.img.src}"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><polygon points="${e.corners.map(p=>p[0]*100+','+p[1]*100).join(' ')}"/></svg>${e.corners.map((p,i)=>`<button class="corner" style="left:${p[0]*100}%;top:${p[1]*100}%" data-corner="${i}" aria-label="Ecke ${i+1}"></button>`).join('')}</div><div class="grid"><button class="btn ghost" onclick="cancelScan()">Abbrechen</button><button class="btn" onclick="applyScan()">Gerade ziehen</button></div></main>`;
 document.querySelectorAll('.corner').forEach(b=>{b.onpointerdown=ev=>{ev.preventDefault();b.setPointerCapture(ev.pointerId);const stage=document.getElementById('scanStage'),poly=stage.querySelector('polygon');const move=m=>{const r=stage.getBoundingClientRect();const i=+b.dataset.corner;e.corners[i]=[Math.min(1,Math.max(0,(m.clientX-r.left)/r.width)),Math.min(1,Math.max(0,(m.clientY-r.top)/r.height))];b.style.left=e.corners[i][0]*100+'%';b.style.top=e.corners[i][1]*100+'%';poly.setAttribute('points',e.corners.map(p=>p[0]*100+','+p[1]*100).join(' '));};b.onpointermove=move;b.onpointerup=()=>b.onpointermove=null;b.onpointercancel=()=>b.onpointermove=null;};});}
window.cancelScan=()=>{scanEditor=null;render();};
window.applyScan=async function(){const e=scanEditor,img=e.img,W=1240,H=1754,out=document.createElement('canvas');out.width=W;out.height=H;const ctx=out.getContext('2d'),src=document.createElement('canvas');src.width=img.naturalWidth;src.height=img.naturalHeight;src.getContext('2d').drawImage(img,0,0);const sd=src.getContext('2d').getImageData(0,0,src.width,src.height),od=ctx.createImageData(W,H),cs=e.corners.map(p=>[p[0]*(src.width-1),p[1]*(src.height-1)]);
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){const u=x/(W-1),v=y/(H-1),top=[cs[0][0]+(cs[1][0]-cs[0][0])*u,cs[0][1]+(cs[1][1]-cs[0][1])*u],bot=[cs[3][0]+(cs[2][0]-cs[3][0])*u,cs[3][1]+(cs[2][1]-cs[3][1])*u],sx=Math.round(top[0]+(bot[0]-top[0])*v),sy=Math.round(top[1]+(bot[1]-top[1])*v),si=(sy*src.width+sx)*4,oi=(y*W+x)*4;for(let k=0;k<3;k++){let val=sd.data[si+k];val=Math.max(0,Math.min(255,(val-128)*1.28+138));od.data[oi+k]=val;}od.data[oi+3]=255;}
 ctx.putImageData(od,0,0);const result=await canvasImage(out,true);scanEditor=null;e.resolve(result);};
function makePdfUrl(canvas){const jpeg=canvas.toDataURL('image/jpeg',0.88).split(',')[1],bin=atob(jpeg);let stream='';for(let i=0;i<bin.length;i++)stream+=bin[i];const objs=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /XObject /Subtype /Image /Width '+canvas.width+' /Height '+canvas.height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+bin.length+' >>\nstream\n'+stream+'\nendstream','<< /Length 44 >>\nstream\nq 595 0 0 842 0 0 cm /Im1 Do Q\nendstream'];let pdf='%PDF-1.4\n',off=[];objs.forEach((o,i)=>{off[i]=pdf.length;pdf+=(i+1)+' 0 obj\n'+o+'\nendobj\n'});const xref=pdf.length;pdf+='xref\n0 6\n0000000000 65535 f \n'+off.map(o=>String(o).padStart(10,'0')+' 00000 n ').join('\n')+'\ntrailer << /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF';const bytes=new Uint8Array(pdf.length);for(let i=0;i<pdf.length;i++)bytes[i]=pdf.charCodeAt(i)&255;return URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));}
window.sendMessage=function(){
  const text=document.getElementById('msgText').value;
  if(!text.trim()&&!pendingImage){error='Bitte Text schreiben oder Bild wählen.';render();return}
  const image=pendingImage?{dataBase64:pendingImage.dataBase64,mimeType:pendingImage.mimeType}:undefined;
  const scan=!!(pendingImage&&pendingImage.scan);
  const driverId=state.me.isAdmin?chatDriver:undefined; const group=chatMode==='gruppe';
  pendingImage=null; clearDrafts(['msgText']);
  act(()=>api('messageSend',{token,driverId,group,text,image,scan}),(image?'Bild':'Nachricht')+' gesendet.');
};

let mapHandle=null,map3d=false,mapFollow=true,mapSelected=null,mapZoom=12;
let trafficData={items:[],radar:[],loadedAt:0,loading:false,error:'',radarLoaded:false};
let trafficFilter='alle',trafficSelected=null,mapCenterOverride=null;
const TRAFFIC_ROADS=['A1','A3','A4','A57','A59','A61','A555','A560','A562','A565'];
const TRAFFIC_HOME={lat:50.627,lng:7.022};
function freshLocations(){const now=Date.now();return state.locations.filter(l=>now-l.updatedAt<5*60*1000&&isFinite(l.lat)&&isFinite(l.lng));}
function speedKmh(l){return l&&l.speed!=null&&isFinite(l.speed)?Math.max(0,Math.round(l.speed*3.6)):null;}
function trafficLabel(l){const v=speedKmh(l);if(v===null)return 'Verkehr unbekannt';if(v<8)return 'Stau / steht';if(v<25)return 'Zähflüssig';return 'Fließt';}
function distKm(a,b){const R=6371,dLat=(b.lat-a.lat)*Math.PI/180,dLng=(b.lng-a.lng)*Math.PI/180,x=Math.sin(dLat/2)**2+Math.cos(a.lat*Math.PI/180)*Math.cos(b.lat*Math.PI/180)*Math.sin(dLng/2)**2;return 2*R*Math.asin(Math.sqrt(x));}
function canSeeRadar(){return !!(state.me.isAdmin||(state.me.blitzer&&statusOf(state.events,state.me.id).key!=='work'));}
async function loadTraffic(force){
  if(trafficData.loading)return;
  if(!force&&Date.now()-trafficData.loadedAt<180000)return;
  trafficData.loading=true;
  const jobs=[];
  for(const road of TRAFFIC_ROADS)for(const svc of ['warning','roadworks','closure']){
    jobs.push(fetch('https://verkehr.autobahn.de/o/autobahn/'+road+'/services/'+svc,{cache:'no-store'})
      .then(r=>{if(!r.ok)throw new Error(r.status);return r.json();})
      .then(d=>({road,svc,arr:Array.isArray(d[svc])?d[svc]:[]})).catch(()=>null));
  }
  try{
    const results=await Promise.all(jobs),now=Date.now(),items=[];
    for(const r of results){if(!r)continue;for(const x of r.arr){
      const lat=Number(x.coordinate&&x.coordinate.lat),lng=Number(x.coordinate&&x.coordinate.long);
      if(!isFinite(lat)||!isFinite(lng))continue;
      const start=x.startTimestamp?Date.parse(x.startTimestamp):null;
      if(r.svc==='warning'&&x.future)continue;
      if(r.svc==='roadworks'&&x.future)continue;
      if(r.svc==='closure'&&x.future&&!(start&&start<=now+86400000))continue;
      const d=distKm(TRAFFIC_HOME,{lat,lng});if(d>95)continue;
      const desc=(Array.isArray(x.description)?x.description:[]).map(v=>String(v).trim()).filter(Boolean);
      const delay=Number(x.delayTimeValue||0);
      items.push({id:r.svc+':'+x.identifier,kind:r.svc==='warning'?'stau':r.svc==='roadworks'?'baustelle':'sperrung',
        road:r.road,title:x.title||r.road,subtitle:(x.subtitle||'').trim(),lat,lng,dist:d,delay:isFinite(delay)?delay:0,
        future:!!x.future,start,geometry:x.geometry&&x.geometry.type==='LineString'?x.geometry:null,
        text:desc.filter(v=>!/^Beginn:|^Zeitraum|^\(Ende/.test(v)).slice(0,4).join(' · ')});
    }}
    items.sort((a,b)=>({stau:0,sperrung:1,baustelle:2}[a.kind]-{stau:0,sperrung:1,baustelle:2}[b.kind])||a.dist-b.dist);
    trafficData.items=items;trafficData.loadedAt=Date.now();trafficData.error=results.some(Boolean)?'':'Verkehrsdaten gerade nicht erreichbar.';
  }catch(e){trafficData.error='Verkehrsdaten gerade nicht erreichbar.';}
  if(!trafficData.radarLoaded){
    try{const r=await fetch('assets/radar-fest.json');const g=await r.json();
      trafficData.radar=(g.features||[]).map(f=>({id:'radar:'+f.properties.id,kind:'radar',road:'Radar fest',lat:f.geometry.coordinates[1],lng:f.geometry.coordinates[0],
        dist:distKm(TRAFFIC_HOME,{lat:f.geometry.coordinates[1],lng:f.geometry.coordinates[0]}),
        title:'Feste Geschwindigkeitskontrolle',subtitle:f.properties.maxspeed?('Tempo '+f.properties.maxspeed+' km/h'):'',text:'Fester Standort aus OpenStreetMap. Keine mobile Live-Meldung.',geometry:null,delay:0,future:false,start:null}))
        .sort((a,b)=>a.dist-b.dist);
      trafficData.radarLoaded=true;
    }catch(e){}
  }
  trafficData.loading=false;
  if(tab==='karte')render();
}
function trafficVisible(){
  let items=trafficData.items;
  if(trafficFilter==='radar')items=canSeeRadar()?trafficData.radar.slice(0,40):[];
  else if(trafficFilter!=='alle')items=items.filter(x=>x.kind===trafficFilter);
  else if(canSeeRadar())items=items.concat(trafficData.radar.slice(0,15));
  return items;
}
function trafficIcon(k){return {stau:'🔴',baustelle:'🚧',sperrung:'⛔',radar:'📸'}[k]||'🚦';}
function trafficKindLabel(k){return {stau:'Stau / Warnung',baustelle:'Baustelle',sperrung:'Sperrung',radar:'Radar fest'}[k]||k;}
function trafficReports(){
  const counts={stau:0,baustelle:0,sperrung:0};
  trafficData.items.forEach(x=>counts[x.kind]++);
  const list=trafficVisible().slice(0,60);
  const filters=[['alle','Alle'],['stau','🔴 Stau '+counts.stau],['baustelle','🚧 Baustellen '+counts.baustelle],['sperrung','⛔ Sperrungen '+counts.sperrung],['radar','📸 Radar']];
  return `<section class="traffic-reports"><div class="row between"><h3>Tagesmeldungen</h3><button class="map-tool" onclick="loadTraffic(true)">↻ Live</button></div>
  <p class="muted">${trafficData.loading?'Live-Verkehr wird geladen …':trafficData.loadedAt?('Stand '+fmtTime(trafficData.loadedAt)+' Uhr · Umkreis 95 km um Meckenheim · direkt in der Karte'):'Live-Verkehr wird geladen …'}${trafficData.error?' · '+esc(trafficData.error):''}</p>
  <div class="traffic-filters">${filters.map(f=>`<button class="${trafficFilter===f[0]?'on':''}" onclick="trafficFilter='${f[0]}';render()">${f[1]}</button>`).join('')}</div>
  ${trafficFilter==='radar'&&!canSeeRadar()?'<p class="muted">📸 Radar nur mit Admin-Freigabe und nicht während laufender Schicht/Fahrt (§ 23 StVO). Admin/Dispo sieht die Planung.</p>':''}
  <div class="traffic-list">${list.length?list.map(x=>`<button class="traffic-item ${trafficSelected===x.id?'sel':''}" onclick="focusTraffic('${esc(x.id)}')">
    <span class="traffic-ico">${trafficIcon(x.kind)}</span><span><b>${esc(x.title)}</b><small>${trafficKindLabel(x.kind)}${x.subtitle?' · '+esc(x.subtitle):''} · ${Math.round(x.dist)} km${x.delay?' · +'+x.delay+' Min.':''}${x.future?' · ab '+fmtDateTime(x.start):''}</small>${x.text?`<small>${esc(x.text)}</small>`:''}</span></button>`).join('')
    :'<p class="muted">Keine Meldung in dieser Auswahl im Umkreis.</p>'}</div>
  <p class="traffic-source">Quelle Verkehr/Baustellen/Sperrungen: Die Autobahn GmbH des Bundes, dl-de/by-2-0. Feste Radarstandorte: © OpenStreetMap-Mitwirkende, ODbL. Keine mobilen Live-Blitzer, kein geteilter Account.</p></section>`;
}
window.loadTraffic=loadTraffic;
window.focusTraffic=id=>{const x=trafficVisible().find(v=>v.id===id)||trafficData.items.find(v=>v.id===id)||trafficData.radar.find(v=>v.id===id);if(!x)return;trafficSelected=id;mapCenterOverride={lat:x.lat,lng:x.lng};mapZoom=Math.max(mapZoom,13);render();};
function mapTab(){
  const isAdmin=state.me.isAdmin===1;
  const fresh=freshLocations().filter(l=>isAdmin||l.driverId===state.me.id);
  const rows=state.drivers.filter(d=>d.active&&(isAdmin||d.id===state.me.id)).map(d=>{
    const l=fresh.find(x=>x.driverId===d.id),st=statusOf(state.events,d.id),v=speedKmh(l);
    return `<button class="map-driver ${mapSelected===d.id?'sel':''}" onclick="focusDriver(${d.id})"><span class="taxi-car" style="background:${esc(d.color||'#f2b705')}">🚕</span><span class="map-driver-main"><b>${esc(d.name)}</b><small>${esc(d.vehicle||'')} · ${esc(st.label)}</small><small>${l?trafficLabel(l)+(v!==null?' · '+v+' km/h':'')+' · vor '+Math.max(0,Math.round((Date.now()-l.updatedAt)/1000))+' Sek.':'Kein Live-Standort'} · ${esc(lastSeenText(d.id))}</small></span><b class="map-speed">${v!==null?v+'<small> km/h</small>':'–'}</b></button>
    ${l?`<div class="map-actions"><a target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${l.lat},${l.lng}&travelmode=driving">🧭 Google Navigation</a></div>`:''}`;
  }).join('');
  setTimeout(()=>{loadTraffic(false);initLiveMap();},0);
  const counts={stau:0,baustelle:0,sperrung:0};trafficData.items.forEach(x=>counts[x.kind]++);
  return `<div class="map-dashboard"><section class="map-stage">
    <div class="map-toolbar"><div><h2>Live-Karte</h2><small>${fresh.length} Taxi live · 🔴 ${counts.stau} Stau/Warnungen · 🚧 ${counts.baustelle} Baustellen · ⛔ ${counts.sperrung} Sperrungen</small></div><span class="spacer"></span>
    <button class="map-tool ${trafficFilter==='stau'?'on':''}" onclick="trafficFilter=trafficFilter==='stau'?'alle':'stau';render()">🚦 Verkehr</button>
    <button class="map-tool ${map3d?'on':''}" onclick="toggleMap3d()">${map3d?'2D':'3D'}</button>
    <button class="map-tool" onclick="mapZoomBy(-1)" aria-label="Verkleinern">−</button>
    <button class="map-tool" onclick="mapZoomBy(1)" aria-label="Vergrößern">+</button>
    <button class="map-tool ${mapFollow?'on':''}" onclick="mapFollow=!mapFollow;render()">Folgen</button></div>
    <div class="map-viewport ${map3d?'is-3d':''}"><div id="liveMap"></div><div id="mapFallback" class="map-fallback" hidden>Karte lädt … Meldungen und Fahrerliste bleiben verfügbar.</div></div>
    <div class="traffic-legend"><span><i class="dot red"></i>Stau/Warnung live</span><span><i class="dot orange"></i>Baustelle</span><span><i class="dot black"></i>Sperrung</span><span>📸 Radar fest${canSeeRadar()?'':' (gesperrt)'}</span><span>Live nur in Schicht</span><span>${state.me.isAdmin?'Admin sieht alle Fahrer':'Fahrer sehen nur sich selbst – Datenschutz'}</span></div>
  </section><aside class="map-list">${trafficReports()}<h3>Fahrerliste</h3>${rows}</aside></div>`;
}
async function loadMapAssets(){
  if(window.MapHelpers&&window.HatchMaps)return;
  if(!document.querySelector('link[data-hatch-maps]')){const l=document.createElement('link');l.rel='stylesheet';l.href='assets/hatch-maps.css';l.dataset.hatchMaps='1';document.head.appendChild(l);}
  for(const src of ['assets/hatch-maps.js','assets/map_helpers.js']){
    if(document.querySelector(`script[src="${src}"]`))continue;
    await new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=src;s.onload=resolve;s.onerror=reject;document.head.appendChild(s);});
  }
}
function trafficOverlays(){
  const items=trafficVisible();
  const lines={type:'FeatureCollection',features:items.filter(x=>x.geometry).map(x=>({type:'Feature',geometry:x.geometry,properties:{kind:x.kind,title:x.title}}))};
  const points={type:'FeatureCollection',features:items.map(x=>({type:'Feature',geometry:{type:'Point',coordinates:[x.lng,x.lat]},properties:{kind:x.kind,title:x.title}}))};
  const color=['match',['get','kind'],'stau','#d92d20','baustelle','#f79009','sperrung','#111111','radar','#7c3aed','#d92d20'];
  return [{id:'traffic',data:lines,layers:[
    {id:'traffic-line-casing',type:'line',source:'traffic',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#ffffff','line-width':['interpolate',['linear'],['zoom'],9,5,14,10],'line-opacity':0.85}},
    {id:'traffic-line',type:'line',source:'traffic',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':color,'line-width':['interpolate',['linear'],['zoom'],9,3,14,7],'line-opacity':0.95}}
  ]},{id:'traffic-points',data:points,layers:[
    {id:'traffic-point',type:'circle',source:'traffic-points',paint:{'circle-color':color,'circle-radius':['interpolate',['linear'],['zoom'],9,4,14,8],'circle-stroke-color':'#ffffff','circle-stroke-width':2}}
  ]}];
}
async function initLiveMap(){
  const el=document.getElementById('liveMap');if(!el)return;
  const fresh=freshLocations();
  const places=fresh.filter(l=>state.me.isAdmin||l.driverId===state.me.id).map(l=>{const d=state.drivers.find(x=>x.id===l.driverId)||{};return{label:(d.name||'Fahrer')+' · '+(speedKmh(l)??'–')+' km/h',lat:Number(l.lat),lng:Number(l.lng),driverId:l.driverId};});
  try{
    await loadMapAssets();
    if(mapHandle&&mapHandle.destroy)mapHandle.destroy();
    const center=mapCenterOverride||(mapFollow?(places.find(p=>p.driverId===mapSelected)||places.find(p=>p.driverId===state.me.id)||places[0]):null)||TRAFFIC_HOME;
    mapHandle=MapHelpers.mountMap(el,{places,center:{lat:center.lat,lng:center.lng},zoom:mapZoom,baseStyle:'light',overlays:trafficOverlays(),
      tooltip:feature=>feature.properties.title||'Verkehrsmeldung',
      marker:(place,index,selected)=>`<div class="taxi-marker ${selected?'sel':''}">🚕<span>${esc((state.drivers.find(d=>d.id===place.driverId)||{}).name||'')}</span></div>`,
      onSelectPlace:i=>{mapSelected=i===null?null:places[i].driverId;if(i!==null)mapCenterOverride=null;render();}
    },()=>{const f=document.getElementById('mapFallback');if(f){f.hidden=false;f.textContent='Karte auf diesem Gerät nicht verfügbar. Tagesmeldungen und Fahrerliste funktionieren.';}});
  }catch(e){const f=document.getElementById('mapFallback');if(f){f.hidden=false;f.textContent='Karte konnte nicht geladen werden. Internet prüfen.';}}
}
window.focusDriver=id=>{mapSelected=id;mapFollow=true;mapCenterOverride=null;render();};
window.toggleMap3d=()=>{map3d=!map3d;render();};
window.mapZoomBy=d=>{mapZoom=Math.max(9,Math.min(18,mapZoom+d));render();};

function adminTab(){
  const now=Date.now(), month=dayKey(now).slice(0,7);
  const monthStart=new Date(month+'-01T00:00:00').getTime();
  const fresh=state.locations.filter(l=>now-l.updatedAt<5*60*1000);
  return `<h2>Admin · Übersicht</h2><section class="card"><h3>📊 Großes Dispo Dashboard</h3><p class="muted">PC & iPad: Live-Karte, Fahrer, Aufträge, Kalender und AI-Kommunikation.</p><a class="btn dark" href="dispo/">Dispo Dashboard öffnen</a></section>
  <section class="card"><h3>Live-Standorte im Dienst</h3>
  ${fresh.length?fresh.map(l=>{const d=state.drivers.find(x=>x.id===l.driverId);return `<div class="row between" style="padding:8px 0">
    <span>${avatar(d||{name:'?',color:'#111'})} <b>${esc(d?d.name:'Fahrer')}</b><br><small class="muted">vor ${Math.max(0,Math.round((now-l.updatedAt)/1000))} Sek. · Genauigkeit ${Math.round(l.accuracy)} m${l.speed!=null?' · '+Math.round(l.speed*3.6)+' km/h':''}</small></span>
    <a class="btn ghost small" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${l.lat},${l.lng}">In Karten öffnen</a></div>`;}).join('')
    :'<p class="muted">Gerade kein Fahrer mit aktivem Live-Standort. Standort gibt es nur bei laufender Schicht und offener App.</p>'}</section>
  <section class="card"><h3>Wer ist jetzt im Dienst?</h3><table><tr><th>Fahrer</th><th>Status</th><th>Heute</th><th>Monat</th></tr>
  ${state.drivers.filter(d=>d.active).map(d=>{const st=statusOf(state.events,d.id);return `<tr><td><b>${esc(d.name)}</b><br><small class="muted">${esc(d.vehicle||'')}</small></td>
    <td><span class="pill ${st.key==='work'?'green':st.key==='pause'?'':'gray'}">${esc(st.label)}</span></td>
    <td>${fmtDur(workedMs(state.events,d.id,new Date(dayKey(now)+'T00:00:00').getTime(),now))}</td>
    <td>${fmtDur(workedMs(state.events,d.id,monthStart,now))}</td></tr>`;}).join('')}</table>
  <label class="label">Monat exportieren</label><input class="input" id="exportMonth" type="month" value="${month}">
  <button class="btn dark" style="width:100%;margin-top:12px" onclick="exportCsv()">CSV für Google Sheets herunterladen</button></section>
  <section class="card"><h3>🟢 Arbeitszeit live (Server) & Freigaben</h3>
  <table><tr><th>Fahrer</th><th>Status</th><th>Arbeitszeit heute</th><th>Pause heute</th><th>Freigabe</th><th>Zuletzt gesehen</th></tr>
  ${state.drivers.filter(d=>d.active).map(d=>{const w=(state.workLive||[]).find(x=>x.driverId===d.id),c=(state.consents||[]).find(x=>x.driverId===d.id),st=statusOf(state.events,d.id);
    return `<tr><td><b>${esc(d.name)}</b><br><small class="muted">${esc(d.vehicle||'')}</small></td>
    <td><span class="pill ${st.key==='work'?'green':st.key==='pause'?'':'gray'}">${esc(st.label)}</span></td>
    <td><b>${w?fmtDurSec(w.todayWorkedMs+(w.status==='work'?Math.max(0,now-(w.serverTime||now)):0)):fmtDur(workedMs(state.events,d.id,new Date(dayKey(now)+'T00:00:00').getTime(),now))}</b></td>
    <td>${w?fmtDur(w.todayPauseMs):'–'}</td>
    <td>${d.isAdmin?'Admin':c&&c.granted?'<b style="color:#067647">erteilt</b>'+(c.at?'<br><small class="muted">'+fmtDateTime(c.at)+'</small>':''):'<b style="color:#b42318">fehlt</b>'}</td>
    <td><small>${esc(lastSeenText(d.id))}</small></td></tr>`;}).join('')}</table>
  <p class="muted">Arbeitszeit wird serverseitig aus Schichtstart/Pause/Ende gerechnet und läuft im Hintergrund weiter. Standort nur während Schicht, Pause/Ende stoppt sofort.</p></section>
  <section class="card"><h3>📋 Live-Aktivitäten</h3>
  ${(state.activities||[]).length?state.activities.slice(0,40).map(a=>`<div class="row between" style="padding:7px 0;border-bottom:1px solid #eee"><span><b>${esc(a.driverName||'Fahrer')}</b> · ${esc(activityLabel(a.type))}${a.detail?'<br><small class="muted">'+esc(a.detail)+'</small>':''}</span><b>${fmtTime(a.at)} Uhr</b></div>`).join(''):'<p class="muted">Noch keine Aktivitäten. Nach Backend-Update erscheinen Login, Schicht, Standort, Hintergrund/Vordergrund und Verbindung hier live.</p>'}</section>
  <section class="card"><h3>Fahrer & PINs</h3>
  ${state.drivers.map(d=>`<div class="row between" style="padding:9px 0">${avatar(d)}<span style="flex:1"><b>${esc(d.name)}</b><br><small class="muted">${esc(d.vehicle||'')} · PIN ${d.pin?'gesetzt':'fehlt'} · ${d.active?'aktiv':'inaktiv'}${d.blitzer?' · Blitzer frei':''}${d.isAdmin?' · Admin':''}</small></span>
    <button class="btn ghost small" onclick="editDriver(${d.id})">Ändern</button></div>`).join('')}
  <div id="driverForm">${driverForm(null)}</div></section>`;
}
function driverForm(d){
  return `<h3>${d?'Fahrer ändern':'Neuer Fahrer'}</h3>
  <input type="hidden" id="dId" value="${d?d.id:''}">
  <label class="label">Name</label><input class="input" id="dName" value="${esc(d?d.name:'')}">
  <label class="label">Fahrzeugnummer (Disponent vergibt)</label><select class="input" id="dVehicleNumber"><option value="">– keine –</option>${[1,2,3,4,5,6,7,8,9,10,11,12].map(n=>`<option value="${n}" ${d&&(Number(d.vehicleNumber)===n||d.vehicle==='Wagen '+n)?'selected':''}>Wagen ${n}</option>`).join('')}</select>
  <label class="label">Wagen Zusatz</label><input class="input" id="dVehicle" value="${esc(d?d.vehicle||'':'')}" placeholder="z. B. Wagen 5 · KTS/RE">
  <label class="label">Farbe</label><select class="input" id="dColor">${COLORS.map(c=>`<option value="${c}" ${d&&d.color===c?'selected':''}>${c}</option>`).join('')}</select>
  <label class="label">Avatar / 3D-Symbol</label><select class="input" id="dAvatar">${Object.keys(AVATARS).map(a=>`<option value="${a}" ${d&&d.avatar===a?'selected':''}>${AVATARS[a]} ${a}</option>`).join('')}</select>
  <label class="label">Blitzer-Bereich freigeben</label><select class="input" id="dBlitzer"><option value="0" ${!d||!d.blitzer?'selected':''}>Nein</option><option value="1" ${d&&d.blitzer?'selected':''}>Ja – nur Link, eigenes Konto</option></select>
  <label class="label">Geschlecht</label><select class="input" id="dGender"><option value="m" ${d&&d.gender==='m'?'selected':''}>Männlich</option><option value="w" ${d&&d.gender==='w'?'selected':''}>Weiblich</option></select>
  <label class="label">Neue PIN (leer = alte bleibt)</label><input class="input" id="dPin" inputmode="numeric" autocomplete="off" placeholder="4–8 Ziffern">
  <label class="label">Aktiv</label><select class="input" id="dActive"><option value="1" ${!d||d.active?'selected':''}>Ja</option><option value="0" ${d&&!d.active?'selected':''}>Nein</option></select>
  <label class="label">Admin</label><input class="input" id="dAdmin" value="${d&&d.isAdmin?'Nur Serhat':'Nein'}" disabled>
  <button class="btn" style="width:100%;margin-top:14px" onclick="saveDriver()">Speichern</button>`;
}
window.editDriver=id=>{const d=state.drivers.find(x=>x.id===id);document.getElementById('driverForm').innerHTML=driverForm(d);document.getElementById('driverForm').scrollIntoView({behavior:'smooth'});};
window.saveDriver=()=>{const nm=document.getElementById('dName').value.trim(),pn=document.getElementById('dPin').value.trim();if(!nm){error='Name fehlt.';render();return}if(pn&&!/^\d{4,8}$/.test(pn)){error='PIN 4–8 Ziffern.';render();return}return act(()=>api('driverSave',{token,id:document.getElementById('dId').value?Number(document.getElementById('dId').value):null,
  name:document.getElementById('dName').value,vehicle:document.getElementById('dVehicle').value||(document.getElementById('dVehicleNumber').value?'Wagen '+document.getElementById('dVehicleNumber').value:''),vehicleNumber:document.getElementById('dVehicleNumber').value?Number(document.getElementById('dVehicleNumber').value):null,color:document.getElementById('dColor').value,avatar:document.getElementById('dAvatar').value,blitzer:Number(document.getElementById('dBlitzer').value),
  gender:document.getElementById('dGender').value,pin:document.getElementById('dPin').value,
  active:Number(document.getElementById('dActive').value),isAdmin:0}),'Fahrer gespeichert.');};
window.exportCsv=async function(){
  try{ const r=await api('exportCsv',{token,month:document.getElementById('exportMonth').value});
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([r.csv],{type:'text/csv;charset=utf-8'}));a.download=r.filename;a.click();
  }catch(e){error=e.message;render();}
};
function profileTab(appName){
  const me=state.me;
  return `<h2>Profil</h2><section class="card"><div class="row">${avatar(me)}<div><b>${esc(me.name)}</b><br><span class="muted">${esc(me.vehicle||'')} · ${esc(appName)}</span></div></div>
  <h3>Farbe</h3><div class="row" style="flex-wrap:wrap">${COLORS.map(c=>`<button aria-label="Farbe ${c}" onclick="saveProfile('${c}')" style="width:44px;height:44px;border-radius:50%;border:${me.color===c?'4px solid #171717':'1px solid #ddd'};background:${c}"></button>`).join('')}</div>
  <h3>Symbol</h3><div class="row" style="flex-wrap:wrap">${Object.entries(AVATARS).map(a=>`<button class="btn ghost small" onclick="saveAvatar('${a[0]}')" aria-label="Symbol ${a[0]}">${a[1]}</button>`).join('')}</div>
  <p class="muted">App-Version ${(window.TAXI_APP_CONFIG&&window.TAXI_APP_CONFIG.VERSION)||'1.3.0'}${backendVersion?' · Backend '+esc(backendVersion):''} · ${lastSync?'Zuletzt synchronisiert '+fmtTime(lastSync)+' Uhr':'Noch nicht synchronisiert'} · Updates kommen automatisch über Internet, gleicher Link.</p>
  <button class="btn ghost" onclick="checkUpdate()">Jetzt auf Update prüfen</button></section>
  <section class="card"><h3>Live-Hintergrund & Mitteilungen</h3>
  <p><b>Ehrlich:</b> Eine Web-App/PWA darf auf iPhone/Android GPS nicht dauerhaft im geschlossenen Hintergrund senden. Live geht zuverlässig nur bei offener App während der Schicht; Bildschirm anlassen hilft. Für echtes Hintergrund-Tracking wäre eine native App mit Standort „Immer erlauben“ nötig.</p>
  <div class="grid"><button class="btn dark" onclick="enableNotifications()">Mitteilungen erlauben</button><button class="btn ghost" onclick="keepAwake()">Bildschirm anlassen</button></div>
  <p class="muted">Datenschutz: Standort nur Schicht, Pause/Ende löscht Position. Fahrer sehen andere Fahrer nicht auf der Karte; nur Admin/Dispo.</p></section>
  ${installHelp(appName)}`;
}
window.enableNotifications=async function(){if(!('Notification' in window)){error='Mitteilungen auf diesem Gerät nicht verfügbar.';render();return}const p=await Notification.requestPermission();notice=p==='granted'?'Mitteilungen erlaubt. Neue Aufträge/Nachrichten werden gemeldet, wenn die App läuft.':'Mitteilungen nicht erlaubt.';render();};
window.keepAwake=async function(){try{if(navigator.wakeLock){wakeLock=await navigator.wakeLock.request('screen');notice='Bildschirm bleibt an, solange die App offen ist.'}else error='Bildschirm-anlassen wird nicht unterstützt.'}catch(e){error='Bildschirm-anlassen nicht möglich.'}render();};
window.saveProfile=color=>act(()=>api('profileUpdate',{token,color,avatar:state.me.avatar||'car'}),'Profil gespeichert.');
window.saveAvatar=avatar=>act(()=>api('profileUpdate',{token,color:state.me.color||'#f2b705',avatar}),'Symbol gespeichert.');
window.checkUpdate=async function(){
  notice='Update-Prüfung läuft …'; render();
  try{
if('serviceWorker' in navigator){ const reg=await navigator.serviceWorker.getRegistration(); if(reg){await reg.update(); if(reg.waiting)location.reload();} }
    notice='App ist aktuell oder lädt die neue Version im Hintergrund.';
  }catch(e){ error='Update-Prüfung nicht möglich. Internet prüfen.'; }
  render();
};
function syncLocation(){
  if(!state) return;
  const st=statusOf(state.events,state.me.id);
  if(st.key==='work') startLocation(); else stopLocation();
}
function startLocation(){
  if(watchId!==null||!navigator.geolocation) return;
  locStatus='wird gestartet';
  watchId=navigator.geolocation.watchPosition(pos=>{
    const now=Date.now(); locStatus='aktiv';
    if(now-lastLocSent<15000) return; lastLocSent=now;
    api('locationUpdate',{token,lat:pos.coords.latitude,lng:pos.coords.longitude,
      accuracy:pos.coords.accuracy||0,speed:pos.coords.speed,heading:pos.coords.heading}).catch(()=>queueActivity('standort','Standort offline, Nachsendung offen'));
  },()=>{const m='nicht erlaubt – Standort in den Handy-Einstellungen erlauben';if(locStatus!==m){locStatus=m;render();}},
  {enableHighAccuracy:true,maximumAge:10000,timeout:20000});
  if(navigator.wakeLock) navigator.wakeLock.request('screen').then(w=>wakeLock=w).catch(()=>{});
}
function stopLocation(){
  if(watchId!==null&&navigator.geolocation) navigator.geolocation.clearWatch(watchId);
  watchId=null; locStatus='aus';
  if(wakeLock){wakeLock.release().catch(()=>{});wakeLock=null;}
}
setInterval(()=>{
  const el=document.getElementById('liveTimer');
  if(el&&state) el.textContent=fmtDurSec(workedMs(state.events,state.me.id,new Date(dayKey(Date.now())+'T00:00:00').getTime(),Date.now()));
},1000);
setInterval(()=>{ if(token&&document.visibilityState==='visible'&&!busy) refresh().catch(()=>{}); },20000);
document.addEventListener('visibilitychange',()=>{
  if(!token) return;
  if(document.visibilityState==='hidden'){ sendActivity('hintergrund','App in Hintergrund – Schicht/Arbeitszeit läuft serverseitig weiter'); }
  else { sendActivity('vordergrund','App wieder im Vordergrund'); flushActivityQueue(); refresh().catch(()=>{}); }
});
setInterval(()=>{ if(token&&state&&statusOf(state.events,state.me.id).key==='work') sendActivity('heartbeat','Schicht läuft'); },60000);
window.addEventListener('online',()=>{ render(); if(token){ sendActivity('verbindung_da','Internet wieder da'); flushActivityQueue(); refresh().catch(()=>{}); } });
window.addEventListener('offline',()=>{ queueActivity('verbindung_weg','Internet verloren'); render(); });
document.addEventListener('gesturestart',e=>e.preventDefault());
document.addEventListener('dblclick',e=>e.preventDefault());
if('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(()=>{});
checkLocPermission();
loadAll();
