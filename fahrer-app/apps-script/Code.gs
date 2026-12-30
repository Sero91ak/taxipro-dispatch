/**
 * Taxi-Zentrum Fahrer App / Admin App
 * Backend: Google Apps Script + Google Sheet + Drive (Bilder)
 * Keine Kosten, keine Passwörter im Code.
 * setup() einmal ausführen: erstellt Sheet, Fahrer und Einrichtungscode.
 * Der Einrichtungscode steht nur im Ausführungsprotokoll und in Script Properties.
 */
const TZ = 'Europe/Berlin';
const APP_VERSION = '3.1.0';
const API_VERSION = 2;
const SEED = [
  [1,'Serhat','Dispo / Admin','m','#111111','crown','',1,1,0],
  [2,'Ilker','Wagen 1','m','#f2b705','car','',0,1,1],
  [3,'Faiz','Wagen 2','m','#2563eb','star','',0,1,2],
  [4,'Monika','Wagen 3','w','#db2777','sun','',0,1,3],
  [5,'Anna','Wagen 4','w','#7c3aed','moon','',0,1,4],
  [6,'Robert','Wagen 5','m','#059669','shield','',0,1,5],
  [7,'Rifat','Wagen 5','m','#0891b2','zap','',0,1,6],
  [8,'Ala','Wagen 6','m','#ea580c','flag','',0,1,7],
  [9,'Necati Akbas','Wagen 7','m','#65a30d','compass','',0,1,8],
  [10,'Georg','Wagen 8','m','#9333ea','anchor','',0,1,9],
  [11,'Mohammed','Wagen 9 · KTS/RE','m','#0f766e','heart','',0,1,10]
];
const TABLES = {
  Fahrer:['id','name','vehicle','gender','color','avatar','pinHash','isAdmin','active','sort','vehicleNumber','blitzer'],
  Sitzungen:['tokenHash','driverId','expiresAt'],
  Schicht:['id','driverId','type','at','atText'],
  Urlaub:['id','driverId','fromDay','toDay','kind','status','note','createdAt'],
  Auftraege:['id','driverId','title','details','pickupAt','fromPlace','toPlace','status','createdAt'],
  Nachrichten:['id','driverId','direction','text','imageFileId','readByAdmin','readByDriver','createdAt','kind','senderId'],
  Standorte:['driverId','lat','lng','accuracy','speed','heading','updatedAt'],
  LoginVersuche:['driverId','fails','lockedUntil'],
  Anfragen:['requestId','action','actorHash','resultJson','createdAt'],
  Kunden:['id','name','address','phone','type','area','note','updatedAt'],
  Abrechnung:['id','customer','area','month','amount','status','note','updatedAt'],
  Unterschriften:['id','customer','month','status','link','note','updatedAt','notifiedAt','readAt','driverId'],
  Streckenpunkte:['id','driverId','lat','lng','accuracy','speed','heading','at'],
  KalenderZuordnung:['id','eventId','driverId','status','note','updatedAt'],
  DMRZ:['id','invoice','original','amount','status','note','updatedAt'],
  Aktivitaeten:['id','driverId','type','detail','at','atText'],
  Freigaben:['id','driverId','location','notifications','battery','platform','note','at','atText']
};

function setup() {
  const props = PropertiesService.getScriptProperties();
  let ss;
  const existingId = props.getProperty('SHEET_ID');
  if (existingId) {
    try { ss = SpreadsheetApp.openById(existingId); } catch (e) { ss = null; }
  }
  if (!ss) {
    ss = SpreadsheetApp.create('Taxi Fahrer App – Datenbank');
    props.setProperty('SHEET_ID', ss.getId());
  }
  // Migration: alte Legacy-Blätter mit fremdem Schema nicht vermischen.
  // Sie bleiben als *_legacy_backup erhalten, neue Tabellen werden sauber angelegt.
  // Ausnahme Fahrer: bereits im neuen Schema angehängte Spalten (id/name/pinHash)
  // werden exakt übernommen, damit gesetzte Admin-/Fahrer-PINs beim Deploy erhalten bleiben.
  const preservedDrivers = [];
  const oldDrivers = ss.getSheetByName('Fahrer');
  if (oldDrivers && oldDrivers.getLastRow() > 1) {
    const head = oldDrivers.getRange(1,1,1,Math.max(oldDrivers.getLastColumn(),1)).getValues()[0].map(function(h){ return String(h||'').trim(); });
    if (head.indexOf('id') >= 0 && head.indexOf('name') >= 0 && head.indexOf('pinHash') >= 0) {
      oldDrivers.getRange(2,1,oldDrivers.getLastRow()-1,head.length).getValues().forEach(function(row){
        const obj = {};
        TABLES.Fahrer.forEach(function(h){ const i = head.indexOf(h); if (i >= 0) obj[h] = row[i]; });
        if (Number(obj.id) >= 1 && Number(obj.id) <= 11 && String(obj.name || '').trim()) preservedDrivers.push(obj);
      });
    }
  }
  Object.keys(TABLES).forEach(function(name){
    const old = ss.getSheetByName(name);
    if (old && old.getLastRow() > 0) {
      const head = old.getRange(1,1,1,Math.max(old.getLastColumn(),1)).getValues()[0].map(function(h){ return String(h||'').trim(); });
      const required = TABLES[name].slice(0, Math.min(3, TABLES[name].length));
      const compatible = required.every(function(h){ return head.indexOf(h) >= 0; });
      if (!compatible) {
        let backup = name + '_legacy_backup';
        let n = 2;
        while (ss.getSheetByName(backup)) backup = name + '_legacy_backup_' + (n++);
        old.setName(backup);
        Logger.log('Legacy-Blatt gesichert als ' + backup + ' (PINs/Daten daraus werden nicht geraten übernommen).');
      }
    }
    ensureSheet_(ss, name, TABLES[name]);
  });
  const drivers = sheet_('Fahrer');
  const existingIds = {};
  drivers_().forEach(function(d){ existingIds[Number(d.id)] = true; });
  SEED.forEach(function(seed){
    if (!existingIds[Number(seed[0])]) {
      const obj = {};
      TABLES.Fahrer.forEach(function(h, i){ obj[h] = seed[i]; });
      appendRowObj_('Fahrer', obj);
    }
  });
  if (preservedDrivers.length) {
    const currentDrivers = drivers_();
    preservedDrivers.forEach(function(p){
      const d = currentDrivers.filter(function(x){ return Number(x.id) === Number(p.id); })[0];
      if (!d) return;
      const patch = {};
      ['vehicle','gender','color','avatar','pinHash','active','sort','vehicleNumber','blitzer'].forEach(function(h){
        if (p[h] !== undefined && p[h] !== '') patch[h] = p[h];
      });
      if (Object.keys(patch).length) updateRow_('Fahrer', d._row, patch);
    });
    Logger.log('Fahrer-PINs/Profile aus vorhandenem Schema erhalten: ' + preservedDrivers.filter(function(p){ return !!p.pinHash; }).length + ' PIN(s).');
  }
  // Admin ist exakt nur Serhat (id 1); alle Fahrer eigene PIN, keine Standard-PIN.
  drivers_().forEach(function(d){
    if (Number(d.id) === 1) updateRow_('Fahrer', d._row, {name:'Serhat', isAdmin:1, active:1});
    else if (Number(d.isAdmin) === 1) updateRow_('Fahrer', d._row, {isAdmin:0});
  });
  const adminNow = drivers_().filter(isSerhat_)[0];
  if (adminNow && pinHashKnown_(adminNow.pinHash)) {
    props.deleteProperty('SETUP_CODE_HASH');
    Logger.log('Admin-PIN ist bereits gesetzt; kein Einrichtungscode nötig.');
  } else if (!props.getProperty('SETUP_CODE_HASH')) {
    const code = String(Math.floor(10000000 + Math.random()*90000000));
    props.setProperty('SETUP_CODE_HASH', hash_('taxi-setup:' + code));
    Logger.log('EINRICHTUNGSCODE (nur Serhat, einmalig): ' + code);
  } else {
    Logger.log('Einrichtungscode existiert bereits. Falls verloren: resetSetupCode() ausführen.');
  }
  if (!props.getProperty('IMAGE_FOLDER_ID')) {
    const folder = DriveApp.createFolder('Taxi Fahrer App – Bilder');
    props.setProperty('IMAGE_FOLDER_ID', folder.getId());
  }
  Logger.log('Sheet: ' + ss.getUrl());
  return 'Bereit. Sheet: ' + ss.getUrl();
}

function resetSetupCode() {
  const code = String(Math.floor(10000000 + Math.random()*90000000));
  PropertiesService.getScriptProperties().setProperty('SETUP_CODE_HASH', hash_('taxi-setup:' + code));
  Logger.log('NEUER EINRICHTUNGSCODE (nur Serhat, einmalig): ' + code);
  return 'Neuer Einrichtungscode steht im Ausführungsprotokoll.';
}

function doGet() {
  return json_({ok:true, app:'Taxi Fahrer App', version:APP_VERSION, apiVersion:API_VERSION, time:new Date().toISOString()});
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const action = String(body.action || '');
    const args = body.args || {};
    const fn = ACTIONS[action];
    if (!fn) throw new Error('Unbekannte Aktion: ' + action);
    return json_({ok:true, version:APP_VERSION, apiVersion:API_VERSION, result:runAction_(action, fn, args)});
  } catch (err) {
    return json_({ok:false, error:String(err && err.message || err)});
  } finally {
    lock.releaseLock();
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function runAction_(action, fn, args) {
  const idempotent = ['shift','vacationCreate','vacationDecide','orderCreate','orderStatus','messageSend','messageRead','profileUpdate','driverSave'];
  const requestId = String(args.requestId || '');
  if (idempotent.indexOf(action) < 0 || !/^[A-Za-z0-9_-]{12,80}$/.test(requestId)) return fn(args);
  const actorHash = args.token ? hash_(String(args.token)) : '';
  const existing = rows_('Anfragen').filter(function(r){
    return String(r.requestId) === requestId && String(r.action) === action && String(r.actorHash || '') === actorHash;
  })[0];
  if (existing) {
    try { return JSON.parse(String(existing.resultJson || '{}')); } catch (e) { return {ok:true, duplicate:true}; }
  }
  const result = fn(args);
  if (!result || result.ok !== false) {
    appendRowObj_('Anfragen', {requestId:requestId, action:action, actorHash:actorHash,
      resultJson:JSON.stringify(result || {ok:true}), createdAt:Date.now()});
    pruneRequests_();
  }
  return result;
}
function pruneRequests_() {
  const rows = rows_('Anfragen');
  if (rows.length <= 1000) return;
  const cutoff = Date.now() - 7*24*60*60*1000;
  rows.filter(function(r){ return Number(r.createdAt) < cutoff; })
    .sort(function(a,b){ return b._row-a._row; })
    .forEach(function(r){ deleteRow_('Anfragen', r._row); });
}
function isoDay_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, TZ, 'yyyy-MM-dd');
  }
  const s = String(value || '').trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : s;
}
function dateTimeText_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, TZ, "yyyy-MM-dd'T'HH:mm");
  }
  return String(value || '');
}
function ss_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) throw new Error('Backend nicht eingerichtet. In Apps Script setup() ausführen.');
  return SpreadsheetApp.openById(id);
}
function ensureSheet_(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1,1,1,headers.length).setValues([headers]);
  } else {
    const width = Math.max(sh.getLastColumn(), 1);
    const current = sh.getRange(1,1,1,width).getValues()[0].map(function(h){ return String(h || '').trim(); });
    headers.forEach(function(h){
      if (current.indexOf(h) < 0) {
        current.push(h);
        sh.getRange(1,current.length).setValue(h);
      }
    });
  }
  sh.setFrozenRows(1);
  const head = headers_(name, sh);
  sh.getRange(1,1,1,head.length).setFontWeight('bold').setBackground('#f2b705');
  const textColumns = {Fahrer:['pinHash'], Urlaub:['fromDay','toDay'], Auftraege:['pickupAt'], Anfragen:['requestId','actorHash','resultJson']};
  (textColumns[name] || []).forEach(function(h){
    const col = head.indexOf(h) + 1;
    if (col > 0) sh.getRange(2,col,Math.max(sh.getMaxRows()-1,1),1).setNumberFormat('@');
  });
  return sh;
}
function headers_(name, existingSheet) {
  const sh = existingSheet || ss_().getSheetByName(name);
  if (!sh || sh.getLastColumn() === 0) return TABLES[name].slice();
  return sh.getRange(1,1,1,sh.getLastColumn()).getValues()[0].map(function(h){ return String(h || '').trim(); });
}
function sheet_(name) { return ensureSheet_(ss_(), name, TABLES[name]); }
function rows_(name) {
  const sh = sheet_(name);
  const values = sh.getDataRange().getValues();
  const head = values[0] || TABLES[name];
  const out = [];
  values.slice(1).forEach(function(r, i){
    if (!r.some(function(v){ return v !== ''; })) return;
    const o = {_row:i+2};
    head.forEach(function(h, j){ o[h] = r[j]; });
    out.push(o);
  });
  return out;
}
function appendRowObj_(name, obj) {
  const head = headers_(name, sheet_(name));
  sheet_(name).appendRow(head.map(function(h){ return obj[h] === undefined ? '' : obj[h]; }));
}
function append_(name, obj) {
  const id = obj.id || nextId_(name);
  obj.id = id;
  appendRowObj_(name, obj);
  return id;
}
function nextId_(name) {
  const rows = rows_(name);
  return rows.reduce(function(m,r){ return Math.max(m, Number(r.id)||0); }, 0) + 1;
}
function updateRow_(name, rowNumber, patch) {
  const sh = sheet_(name);
  const head = headers_(name, sh);
  Object.keys(patch).forEach(function(k){
    const col = head.indexOf(k) + 1;
    if (col > 0) sh.getRange(rowNumber, col).setValue(patch[k]);
  });
}
function deleteRow_(name, rowNumber) { sheet_(name).deleteRow(rowNumber); }
function hash_(s) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)).replace(/=+$/,'');
}
function randomToken_() {
  return Utilities.getUuid().replace(/-/g,'') + Utilities.getUuid().replace(/-/g,'');
}
function hashPin_(pin) {
  const salt = Utilities.getUuid();
  return salt + ':' + hash_(salt + ':' + pin);
}
function sha256Hex_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)
    .map(function(b){ return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}
function checkPin_(stored, pin) {
  stored = String(stored || ''); pin = String(pin || '');
  if (!stored) return false;
  if (stored.indexOf(':') >= 0) {
    const parts = stored.split(':');
    return hash_(parts[0] + ':' + pin) === parts[1];
  }
  // Legacy-Formate erkennen und beim Login auf Salt-Hash upgraden.
  return stored === hash_(pin) || stored.toLowerCase() === sha256Hex_(pin) ||
    stored === hash_('taxi:' + pin) || stored.toLowerCase() === sha256Hex_('taxi:' + pin);
}
function pinHashKnown_(stored) {
  stored = String(stored || '');
  return /^[^:]+:[A-Za-z0-9_-]{20,}$/.test(stored) || /^[a-f0-9]{64}$/i.test(stored) || /^[A-Za-z0-9_-]{40,}$/.test(stored);
}

function pinProblem_(pin, exceptDriverId) {
  pin = String(pin || '');
  if (!/^\d{4,8}$/.test(pin)) return 'PIN 4–8 Ziffern.';
  var weak = ['1234','9876','123456','654321','12345678','87654321','0000','1111','2222','3333','4444','5555','6666','7777','8888','9999','000000','111111','123123','112233'];
  if (weak.indexOf(pin) >= 0 || /^(\d)\1+$/.test(pin)) return 'Diese PIN ist zu einfach. Bitte eigene, nicht erratbare PIN wählen (keine 1234/9876).';
  var dup = drivers_().some(function(d){ return Number(d.id) !== Number(exceptDriverId||0) && d.pinHash && checkPin_(d.pinHash, pin); });
  if (dup) return 'Diese PIN nutzt schon ein anderer Fahrer. Jeder Fahrer braucht seine eigene PIN.';
  return '';
}
function isSerhat_(d) { return d && Number(d.id) === 1 && String(d.name).trim().toLowerCase() === 'serhat'; }
function drivers_() {
  return rows_('Fahrer').filter(function(d){ return Number(d.id) >= 1 && String(d.name || '').trim(); }).sort(function(a,b){ return Number(a.sort)-Number(b.sort); });
}
function publicDriver_(d, full) {
  const o = {id:Number(d.id), name:String(d.name), vehicle:d.vehicle || null, gender:String(d.gender||'m'),
    color:String(d.color||'#f2b705'), avatar:String(d.avatar||'car'), vehicleNumber:d.vehicleNumber===''?null:Number(d.vehicleNumber), blitzer:Number(d.blitzer)||0, isAdmin:Number(d.isAdmin)||0};
  if (full) { o.pin = d.pinHash ? 'gesetzt' : ''; o.active = Number(d.active)||0; }
  return o;
}
function makeSession_(driverId) {
  const token = randomToken_();
  appendRowObj_('Sitzungen', {tokenHash:hash_(token), driverId:Number(driverId), expiresAt:Date.now() + 60*24*60*60*1000});
  return token;
}
function auth_(token) {
  if (!token) throw new Error('Sitzung abgelaufen. Bitte neu einloggen.');
  const h = hash_(String(token));
  const s = rows_('Sitzungen').filter(function(r){ return r.tokenHash === h; })[0];
  if (!s || Number(s.expiresAt) < Date.now()) throw new Error('Sitzung abgelaufen. Bitte neu einloggen.');
  const d = drivers_().filter(function(x){ return Number(x.id) === Number(s.driverId); })[0];
  if (!d || Number(d.active) !== 1) throw new Error('Konto nicht aktiv.');
  return d;
}
function authAdmin_(token) {
  const d = auth_(token);
  if (!isSerhat_(d) || Number(d.isAdmin) !== 1) throw new Error('Nur für Serhat als Admin / Dispo.');
  return d;
}
function attempt_(driverId) {
  return rows_('LoginVersuche').filter(function(r){ return Number(r.driverId) === Number(driverId); })[0] || null;
}
function recordFail_(driverId) {
  const att = attempt_(driverId);
  const fails = (att ? Number(att.fails)||0 : 0) + 1;
  const lockedUntil = fails >= 5 ? Date.now() + 15*60*1000 : 0;
  if (att) updateRow_('LoginVersuche', att._row, {fails:lockedUntil?0:fails, lockedUntil:lockedUntil});
  else appendRowObj_('LoginVersuche', {driverId:Number(driverId), fails:lockedUntil?0:fails, lockedUntil:lockedUntil});
  return lockedUntil;
}
function clearFails_(driverId) {
  const att = attempt_(driverId);
  if (att) updateRow_('LoginVersuche', att._row, {fails:0, lockedUntil:0});
}
function lastShiftType_(driverId) {
  const ev = rows_('Schicht').filter(function(r){ return Number(r.driverId) === Number(driverId); })
    .sort(function(a,b){ return Number(b.at)-Number(a.at); });
  return ev.length ? String(ev[0].type) : 'none';
}
function clearLocation_(driverId) {
  const rows = rows_('Standorte').filter(function(r){ return Number(r.driverId) === Number(driverId); });
  rows.sort(function(a,b){ return b._row-a._row; }).forEach(function(r){ deleteRow_('Standorte', r._row); });
}
function imageData_(fileId) {
  if (!fileId) return null;
  try {
    const blob = DriveApp.getFileById(String(fileId)).getBlob();
    if (blob.getBytes().length > 2500000) return null;
    return 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
  } catch (e) { return null; }
}


function haversineM_(a,b,c,d){var R=6371000,x=(c-a)*Math.PI/180,y=(d-b)*Math.PI/180;var h=Math.sin(x/2)*Math.sin(x/2)+Math.cos(a*Math.PI/180)*Math.cos(c*Math.PI/180)*Math.sin(y/2)*Math.sin(y/2);return 2*R*Math.asin(Math.sqrt(h));}
function tripType_(title,color){var t=String(title||'').toUpperCase();if(String(color)==='11'||t.indexOf('KTS')>=0)return t.indexOf(' BF')>=0?'KTS BF':t.indexOf(' NB')>=0?'KTS NB':'KTS PRÜFEN';if(String(color)==='5'||/\b(RE|RSVG|BG)\b/.test(t))return 'RE';if(String(color)==='10'||/\bFP\b/.test(t))return 'FP';if(t.indexOf('PRIVAT')>=0)return 'Privat';return 'Barfahrt';}
function berlinDay_(ms){return Utilities.formatDate(new Date(ms),TZ,'yyyy-MM-dd');}

function logActivity_(driverId, type, detail) {
  try {
    const now = Date.now();
    append_('Aktivitaeten', {driverId:Number(driverId), type:String(type).slice(0,40),
      detail:String(detail || '').slice(0,200), at:now,
      atText:Utilities.formatDate(new Date(now), TZ, 'dd.MM.yyyy HH:mm:ss')});
  } catch (e) {}
}
function latestConsent_(driverId) {
  const rows = rows_('Freigaben').filter(function(r){ return Number(r.driverId) === Number(driverId); })
    .sort(function(a,b){ return Number(b.at)-Number(a.at); });
  return rows[0] || null;
}
function consentOk_(driverId) {
  const c = latestConsent_(driverId);
  return !!(c && Number(c.location) === 1);
}
function workLive_(driverId, now) {
  const ev = rows_('Schicht').filter(function(e){ return Number(e.driverId) === Number(driverId); })
    .sort(function(a,b){ return Number(a.at)-Number(b.at); });
  const last = ev[ev.length-1];
  const status = !last ? 'off' : last.type === 'pause' ? 'pause' : last.type === 'end' ? 'off' : 'work';
  const dayStart = new Date(berlinDay_(now) + 'T00:00:00').getTime();
  let worked = 0, pauseMs = 0, since = null, pauseSince = null, shiftStart = null;
  ev.forEach(function(e){
    const at = Number(e.at);
    if (e.type === 'start') { shiftStart = at; since = at; }
    else if (e.type === 'pause') { if (since) worked += Math.max(0, Math.min(now, at) - Math.max(since, dayStart)); since = null; pauseSince = at; }
    else if (e.type === 'resume') { if (pauseSince) pauseMs += Math.max(0, Math.min(now, at) - Math.max(pauseSince, dayStart)); pauseSince = null; since = at; }
    else if (e.type === 'end') { if (since) worked += Math.max(0, Math.min(now, at) - Math.max(since, dayStart)); if (pauseSince) pauseMs += Math.max(0, Math.min(now, at) - Math.max(pauseSince, dayStart)); since = null; pauseSince = null; }
  });
  if (since) worked += Math.max(0, now - Math.max(since, dayStart));
  if (pauseSince) pauseMs += Math.max(0, now - Math.max(pauseSince, dayStart));
  return {driverId:Number(driverId), status:status, since:last ? Number(last.at) : null,
    shiftStart:(status === 'off' ? null : shiftStart), todayWorkedMs:worked, todayPauseMs:pauseMs, serverTime:now};
}

const ACTIONS = {
  health: function() {
    return {ok:true, version:APP_VERSION, apiVersion:API_VERSION, serverTime:Date.now(),
      capabilities:['bootstrap','login','shift','orders','calendar-readonly','calendar-assign','track-control','chat','scan','live-location','live-activities','consent-flow','background-heartbeat','dispo-overview','customers','billing','signatures','signature-notifications','dmrz','sheets','drive']};
  },
  bootstrap: function() {
    const all = drivers_().filter(function(d){ return Number(d.active) === 1; });
    const needsSetup = !all.some(function(d){ return isSerhat_(d) && pinHashKnown_(d.pinHash); });
    return {drivers:all.map(function(d){ return publicDriver_(d,false); }),
      needsSetup:needsSetup, canSetup:needsSetup, version:APP_VERSION, apiVersion:API_VERSION, serverTime:Date.now()};
  },
  setupAdmin: function(args) {
    const code = String(args.code||''), pin = String(args.pin||'');
    if (!/^\d{8}$/.test(code) || !/^\d{4,8}$/.test(pin)) return {ok:false, token:null, error:'Code 8 Ziffern, PIN 4–8 Ziffern.'};
    var pp = pinProblem_(pin, 1); if (pp) return {ok:false, token:null, error:pp};
    const att = attempt_(0);
    if (att && Number(att.lockedUntil) > Date.now()) return {ok:false, token:null, error:'Zu viele Fehlversuche. Bitte 15 Minuten warten.'};
    const expected = PropertiesService.getScriptProperties().getProperty('SETUP_CODE_HASH');
    if (!expected || hash_('taxi-setup:' + code) !== expected) {
      const locked = recordFail_(0);
      return {ok:false, token:null, error:locked?'Zu viele Fehlversuche. Bitte 15 Minuten warten.':'Einrichtungscode falsch.'};
    }
    clearFails_(0);
    const admin = drivers_().filter(isSerhat_)[0];
    if (!admin) return {ok:false, token:null, error:'Kein Admin vorhanden.'};
    if (pinHashKnown_(admin.pinHash)) return {ok:false, token:null, error:'Admin-PIN ist bereits gesetzt. Bitte einloggen.'};
    updateRow_('Fahrer', admin._row, {pinHash:hashPin_(pin)});
    PropertiesService.getScriptProperties().deleteProperty('SETUP_CODE_HASH');
    return {ok:true, token:makeSession_(admin.id), error:null};
  },
  login: function(args) {
    const d = drivers_().filter(function(x){ return Number(x.id) === Number(args.driverId); })[0];
    if (!d || Number(d.active) !== 1) return {ok:false, token:null, error:'Konto nicht aktiv.'};
    if (!d.pinHash) return {ok:false, token:null, error:'Für dich ist noch keine PIN gesetzt. Bitte Dispo fragen.'};
    const att = attempt_(d.id);
    if (att && Number(att.lockedUntil) > Date.now()) return {ok:false, token:null, error:'Zu viele Fehlversuche. Bitte 15 Minuten warten.'};
    if (!checkPin_(d.pinHash, String(args.pin||'').trim())) {
      const locked = recordFail_(d.id);
      return {ok:false, token:null, error:locked?'Zu viele Fehlversuche. Bitte 15 Minuten warten.':'PIN falsch. Bitte prüfen oder Dispo fragen.'};
    }
    clearFails_(d.id);
    logActivity_(d.id, 'login', 'Login erfolgreich');
    if (String(d.pinHash).indexOf(':') < 0) updateRow_('Fahrer', d._row, {pinHash:hashPin_(String(args.pin||'').trim())});
    return {ok:true, token:makeSession_(d.id), error:null};
  },
  logout: function(args) {
    const h = hash_(String(args.token||''));
    const rows = rows_('Sitzungen').filter(function(r){ return r.tokenHash === h; });
    rows.forEach(function(r){ logActivity_(r.driverId, 'logout', 'Abgemeldet'); clearLocation_(r.driverId); });
    rows.sort(function(a,b){ return b._row-a._row; }).forEach(function(r){ deleteRow_('Sitzungen', r._row); });
    return {ok:true};
  },
  state: function(args) {
    const me = auth_(args.token);
    const isAdmin = Number(me.isAdmin) === 1;
    const all = drivers_();
    const nameOf = function(id){ const d=all.filter(function(x){return Number(x.id)===Number(id);})[0]; return d?String(d.name):'Fahrer'; };
    const since = Date.now() - 731*24*60*60*1000; // Kalender/Export bis 2 Jahre
    const events = rows_('Schicht').filter(function(e){ return Number(e.at) > since && (isAdmin || Number(e.driverId)===Number(me.id)); })
      .sort(function(a,b){ return Number(a.at)-Number(b.at); })
      .map(function(e){ return {id:Number(e.id), driverId:Number(e.driverId), type:String(e.type), at:Number(e.at)}; });
    const lastType = {};
    rows_('Schicht').sort(function(a,b){return Number(a.at)-Number(b.at);}).forEach(function(e){ lastType[e.driverId]=String(e.type); });
    const locations = [];
    rows_('Standorte').forEach(function(l){
      const t = lastType[l.driverId];
      if (t !== 'start' && t !== 'resume') { clearLocation_(l.driverId); return; }
      if (isAdmin || Number(l.driverId)===Number(me.id)) locations.push({
        driverId:Number(l.driverId), lat:Number(l.lat), lng:Number(l.lng), accuracy:Number(l.accuracy)||0,
        speed:l.speed===''?null:Number(l.speed), heading:l.heading===''?null:Number(l.heading), updatedAt:Number(l.updatedAt)});
    });
    return {
      version:APP_VERSION, apiVersion:API_VERSION, serverTime:Date.now(),
      me:publicDriver_(me,true),
      drivers:all.map(function(d){ return publicDriver_(d, isAdmin || Number(d.id)===Number(me.id)); }),
      events:events,
      vacations:rows_('Urlaub').filter(function(v){ return isAdmin || Number(v.driverId)===Number(me.id) || v.status==='genehmigt'; })
        .sort(function(a,b){ return Number(b.createdAt)-Number(a.createdAt); })
        .map(function(v){ return {id:Number(v.id), driverId:Number(v.driverId), driverName:nameOf(v.driverId),
          fromDay:isoDay_(v.fromDay), toDay:isoDay_(v.toDay), kind:String(v.kind), status:String(v.status), note:v.note||null}; }),
      orders:rows_('Auftraege').filter(function(o){ return isAdmin || o.driverId==='' || Number(o.driverId)===Number(me.id); })
        .sort(function(a,b){ return Number(b.createdAt)-Number(a.createdAt); }).slice(0,200)
        .map(function(o){ return {id:Number(o.id), driverId:o.driverId===''?null:Number(o.driverId), title:String(o.title),
          details:o.details||null, pickupAt:dateTimeText_(o.pickupAt) || null, fromPlace:o.fromPlace||null, toPlace:o.toPlace||null,
          status:String(o.status), createdAt:Number(o.createdAt)}; }),
      messages:rows_('Nachrichten').filter(function(m){ return isAdmin || Number(m.driverId)===Number(me.id) || String(m.direction)==='gruppe' || Number(m.driverId)===0; })
        .sort(function(a,b){ return Number(a.createdAt)-Number(b.createdAt); }).slice(-300)
        .map(function(m, idx, arr){ return {id:Number(m.id), driverId:Number(m.driverId), driverName:nameOf(m.driverId),
          direction:String(m.direction), senderId:m.senderId===''?null:Number(m.senderId), kind:String(m.kind || (m.imageFileId ? 'bild' : 'text')), text:String(m.text||''), imageUrl:idx >= arr.length-60 ? imageData_(m.imageFileId) : null,
          readByAdmin:Number(m.readByAdmin)||0, readByDriver:Number(m.readByDriver)||0, createdAt:Number(m.createdAt)}; }),
      locations:locations,
      activities:rows_('Aktivitaeten').filter(function(a){ return isAdmin || Number(a.driverId)===Number(me.id); })
        .sort(function(a,b){ return Number(b.at)-Number(a.at); }).slice(0,200)
        .map(function(a){ return {id:Number(a.id), driverId:Number(a.driverId), driverName:nameOf(a.driverId),
          type:String(a.type), detail:String(a.detail||''), at:Number(a.at)}; }),
      consents:all.filter(function(d){ return isAdmin || Number(d.id)===Number(me.id); }).map(function(d){
        const c = latestConsent_(d.id);
        return {driverId:Number(d.id), driverName:String(d.name), granted:!!(c && Number(c.location)===1),
          location:c?Number(c.location)||0:0, notifications:c?Number(c.notifications)||0:0,
          battery:c?Number(c.battery)||0:0, platform:c?String(c.platform||''):'', at:c?Number(c.at):null};
      }),
      workLive:all.filter(function(d){ return isAdmin || Number(d.id)===Number(me.id); })
        .map(function(d){ return workLive_(d.id, Date.now()); })
    };
  },
  shift: function(args) {
    const me = auth_(args.token);
    const type = String(args.type||'');
    const last = lastShiftType_(me.id);
    const valid = {start:['none','end'], pause:['start','resume'], resume:['pause'], end:['start','resume','pause']};
    if (!valid[type] || valid[type].indexOf(last) < 0) return {ok:false, error:'Das geht in diesem Status nicht.'};
    if (type === 'start' && Number(me.isAdmin) !== 1 && !consentOk_(me.id))
      return {ok:false, error:'FREIGABE_FEHLT: Bitte zuerst Standort-Freigabe erteilen (Freigabe-Ablauf in der App).'};
    const now = Date.now();
    append_('Schicht', {driverId:Number(me.id), type:type, at:now,
      atText:Utilities.formatDate(new Date(now), TZ, 'dd.MM.yyyy HH:mm:ss')});
    logActivity_(me.id, 'schicht_' + type, {start:'Schicht gestartet',pause:'Pause begonnen',resume:'Pause beendet',end:'Schicht beendet'}[type]);
    if (type === 'pause' || type === 'end') clearLocation_(me.id);
    return {ok:true, error:null, type:type, at:now, serverTime:now};
  },
  locationUpdate: function(args) {
    const me = auth_(args.token);
    const last = lastShiftType_(me.id);
    if (last !== 'start' && last !== 'resume') { clearLocation_(me.id); return {ok:false, error:'Standort nur während der Schicht.'}; }
    const vals = {driverId:Number(me.id), lat:Number(args.lat), lng:Number(args.lng), accuracy:Number(args.accuracy)||0,
      speed:args.speed==null?'':Number(args.speed), heading:args.heading==null?'':Number(args.heading), updatedAt:Date.now()};
    if (!(vals.lat>=-90&&vals.lat<=90&&vals.lng>=-180&&vals.lng<=180)) return {ok:false,error:'Standort ungültig.'};
    const existing = rows_('Standorte').filter(function(r){ return Number(r.driverId)===Number(me.id); })[0];
    if (existing) updateRow_('Standorte', existing._row, vals);
    else appendRowObj_('Standorte', vals);
    const pts=rows_('Streckenpunkte').filter(function(r){return Number(r.driverId)===Number(me.id);}).sort(function(a,b){return Number(b.at)-Number(a.at);});
    const lastPt=pts[0]; const dist=lastPt?haversineM_(Number(lastPt.lat),Number(lastPt.lng),vals.lat,vals.lng):999;
    if(!lastPt||vals.updatedAt-Number(lastPt.at)>=20000||dist>=30){
      var speed=vals.speed;
      if((speed===''||speed==null)&&lastPt&&vals.updatedAt>Number(lastPt.at))speed=dist/((vals.updatedAt-Number(lastPt.at))/1000);
      append_('Streckenpunkte',{driverId:Number(me.id),lat:vals.lat,lng:vals.lng,accuracy:vals.accuracy,speed:speed==null?'':speed,heading:vals.heading,at:vals.updatedAt});
      if(pts.length>20000){pts.slice(19000).sort(function(a,b){return b._row-a._row;}).forEach(function(r){deleteRow_('Streckenpunkte',r._row);});}
    }
    const lastAct = rows_('Aktivitaeten').filter(function(a){ return Number(a.driverId)===Number(me.id) && a.type==='standort'; })
      .sort(function(a,b){ return Number(b.at)-Number(a.at); })[0];
    if (!lastAct || vals.updatedAt - Number(lastAct.at) >= 60000)
      logActivity_(me.id, 'standort', 'Standort aktualisiert' + (vals.speed!==''&&vals.speed!=null ? ' · ' + Math.round(Number(vals.speed)*3.6) + ' km/h' : ''));
    return {ok:true, error:null, updatedAt:vals.updatedAt};
  },
  activity: function(args) {
    const me = auth_(args.token);
    const allowed = ['hintergrund','vordergrund','verbindung_weg','verbindung_da','heartbeat','app_geoeffnet'];
    const type = String(args.type || '');
    if (allowed.indexOf(type) < 0) return {ok:false, error:'Aktivität unbekannt.'};
    if (type === 'heartbeat') {
      const lastHb = rows_('Aktivitaeten').filter(function(a){ return Number(a.driverId)===Number(me.id) && a.type==='heartbeat'; })
        .sort(function(a,b){ return Number(b.at)-Number(a.at); })[0];
      if (lastHb && Date.now() - Number(lastHb.at) < 45000) return {ok:true, throttled:true, serverTime:Date.now()};
    }
    logActivity_(me.id, type, String(args.detail || '').slice(0,200));
    return {ok:true, serverTime:Date.now(), work:workLive_(me.id, Date.now())};
  },
  consentSave: function(args) {
    const me = auth_(args.token);
    const now = Date.now();
    append_('Freigaben', {driverId:Number(me.id), location:Number(args.location)?1:0,
      notifications:Number(args.notifications)?1:0, battery:Number(args.battery)?1:0,
      platform:String(args.platform || '').slice(0,40), note:String(args.note || '').slice(0,200),
      at:now, atText:Utilities.formatDate(new Date(now), TZ, 'dd.MM.yyyy HH:mm:ss')});
    logActivity_(me.id, 'freigabe', 'Standort ' + (Number(args.location)?'erteilt':'fehlt') +
      ', Benachrichtigungen ' + (Number(args.notifications)?'erteilt':'fehlt') +
      ', Akku ' + (Number(args.battery)?'ohne Einschränkung':'PRÜFEN'));
    return {ok:true, granted:!!Number(args.location), at:now};
  },
  locationStop: function(args) { const me=auth_(args.token); clearLocation_(me.id); return {ok:true}; },
  vacationCreate: function(args) {
    const me = auth_(args.token);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(args.fromDay) || !/^\d{4}-\d{2}-\d{2}$/.test(args.toDay)) return {ok:false,error:'Datum prüfen.'};
    if (args.toDay < args.fromDay) return {ok:false,error:'Bis-Datum liegt vor Von-Datum.'};
    if (['urlaub','ferien','krank','frei'].indexOf(args.kind)<0) return {ok:false,error:'Art prüfen.'};
    const overlap = rows_('Urlaub').some(function(v){ return Number(v.driverId)===Number(me.id) && v.status!=='abgelehnt' && isoDay_(v.fromDay) <= args.toDay && isoDay_(v.toDay) >= args.fromDay; });
    if (overlap) return {ok:false,error:'Für diesen Zeitraum gibt es schon einen Antrag.'};
    append_('Urlaub', {driverId:Number(me.id), fromDay:args.fromDay, toDay:args.toDay, kind:args.kind,
      status:Number(me.isAdmin)===1?'genehmigt':'beantragt', note:String(args.note||'').slice(0,300), createdAt:Date.now()});
    return {ok:true,error:null};
  },
  vacationDecide: function(args) {
    const me = auth_(args.token);
    const v = rows_('Urlaub').filter(function(x){ return Number(x.id)===Number(args.id); })[0];
    if (!v) return {ok:false};
    if (args.action === 'loeschen') {
      if (Number(me.isAdmin)!==1 && Number(v.driverId)!==Number(me.id)) throw new Error('Nicht erlaubt.');
      deleteRow_('Urlaub', v._row);
    } else {
      if (Number(me.isAdmin)!==1) throw new Error('Nur Admin.');
      if (['genehmigt','abgelehnt'].indexOf(args.action)<0) throw new Error('Aktion ungültig.');
      updateRow_('Urlaub', v._row, {status:args.action});
    }
    return {ok:true};
  },
  orderCreate: function(args) {
    authAdmin_(args.token);
    if (!String(args.title||'').trim()) throw new Error('Titel fehlt.');
    if (args.driverId != null && args.driverId !== '') {
      const drv = drivers_().filter(function(d){ return Number(d.id)===Number(args.driverId); })[0];
      if (!drv || Number(drv.active)!==1) throw new Error('Fahrer nicht aktiv oder nicht gefunden.');
    }
    if (args.pickupAt && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(String(args.pickupAt))) throw new Error('Abholzeit prüfen.');
    append_('Auftraege', {driverId:args.driverId==null?'':Number(args.driverId), title:String(args.title).slice(0,160),
      details:String(args.details||'').slice(0,600), pickupAt:String(args.pickupAt||''), fromPlace:String(args.fromPlace||'').slice(0,200),
      toPlace:String(args.toPlace||'').slice(0,200), status:'offen', createdAt:Date.now()});
    return {ok:true};
  },
  orderStatus: function(args) {
    const me = auth_(args.token);
    const o = rows_('Auftraege').filter(function(x){ return Number(x.id)===Number(args.id); })[0];
    if (!o) return {ok:false};
    if (args.status === 'loeschen') {
      if (Number(me.isAdmin)!==1) throw new Error('Nur Admin.');
      deleteRow_('Auftraege', o._row);
    } else {
      if (['offen','angenommen','unterwegs','angekommen','aufgenommen','erledigt','abgesagt'].indexOf(args.status)<0) throw new Error('Status ungültig.');
      if (Number(me.isAdmin)!==1 && o.driverId!=='' && Number(o.driverId)!==Number(me.id)) throw new Error('Auftrag gehört einem anderen Fahrer.');
      updateRow_('Auftraege', o._row, {status:args.status, driverId:o.driverId===''?Number(me.id):o.driverId});
    }
    return {ok:true};
  },
  messageSend: function(args) {
    const me = auth_(args.token);
    const text = String(args.text||'').trim().slice(0,1000);
    if (!text && !args.image) return {ok:false,error:'Bitte Text schreiben oder Bild wählen.'};
    const isAdmin = Number(me.isAdmin)===1;
    const group = !!args.group; const target = group ? 0 : (isAdmin ? Number(args.driverId || me.id) : Number(me.id));
    let fileId = '';
    if (args.image) {
      if (['image/jpeg','image/png','image/webp'].indexOf(args.image.mimeType)<0) return {ok:false,error:'Nur JPG, PNG oder WebP.'};
      if (String(args.image.dataBase64||'').length > 8000000) return {ok:false,error:'Bild zu groß.'};
      const props = PropertiesService.getScriptProperties();
      let folderId = props.getProperty('IMAGE_FOLDER_ID');
      let folder;
      if (folderId) { try { folder = DriveApp.getFolderById(folderId); } catch(e) { folder = null; } }
      if (!folder) { folder = DriveApp.createFolder('Taxi Fahrer App – Bilder'); props.setProperty('IMAGE_FOLDER_ID', folder.getId()); }
      const ext = args.image.mimeType === 'image/png' ? 'png' : (args.image.mimeType === 'image/webp' ? 'webp' : 'jpg');
      const blob = Utilities.newBlob(Utilities.base64Decode(args.image.dataBase64), args.image.mimeType,
        'fahrer-' + target + '-' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmmss') + '.' + ext);
      fileId = folder.createFile(blob).getId();
    }
    const kind = args.image ? (args.scan ? 'scan' : 'bild') : 'text';
    append_('Nachrichten', {driverId:target, senderId:Number(me.id), direction:group?'gruppe':isAdmin?'von_dispo':'an_dispo', text:text, imageFileId:fileId,
      readByAdmin:isAdmin||group?1:0, readByDriver:isAdmin&&!group?0:1, createdAt:Date.now(), kind:kind});
    return {ok:true,error:null};
  },
  messageRead: function(args) {
    const me = auth_(args.token);
    const isAdmin = Number(me.isAdmin)===1;
    rows_('Nachrichten').forEach(function(m){
      if (isAdmin && args.driverId && Number(m.driverId)===Number(args.driverId)) updateRow_('Nachrichten', m._row, {readByAdmin:1});
      else if (!isAdmin && Number(m.driverId)===Number(me.id)) updateRow_('Nachrichten', m._row, {readByDriver:1});
    });
    return {ok:true};
  },
  profileUpdate: function(args) {
    const me = auth_(args.token);
    if (!/^#[0-9a-fA-F]{6}$/.test(String(args.color||''))) throw new Error('Farbe ungültig.');
    updateRow_('Fahrer', me._row, {color:args.color, avatar:String(args.avatar||'car').slice(0,20)});
    return {ok:true};
  },
  driverSave: function(args) {
    authAdmin_(args.token);
    const name = String(args.name||'').trim();
    if (!name) throw new Error('Name fehlt.');
    const pin = String(args.pin||'');
    if (pin) { var pp2 = pinProblem_(pin, args.id||0); if (pp2) throw new Error(pp2); }
    const vals = {name:name.slice(0,60), vehicle:String(args.vehicle||'').slice(0,60), vehicleNumber:args.vehicleNumber==null?'':Number(args.vehicleNumber), blitzer:Number(args.blitzer)?1:0, color:/^#[0-9a-fA-F]{6}$/.test(String(args.color||''))?args.color:'#f2b705', avatar:String(args.avatar||'car').slice(0,20),
      gender:args.gender==='w'?'w':'m', active:Number(args.active)?1:0, isAdmin:0}; // Admin ist exakt nur Serhat (id 1), siehe unten
    if (pin) vals.pinHash = hashPin_(pin);
    if (args.id) {
      const d = drivers_().filter(function(x){ return Number(x.id)===Number(args.id); })[0];
      if (!d) throw new Error('Fahrer nicht gefunden.');
      if (isSerhat_(d)) { vals.name='Serhat'; vals.isAdmin=1; vals.active=1; } else { vals.isAdmin=0; if (vals.name.trim().toLowerCase()==='serhat') throw new Error('Name Serhat ist für den Admin reserviert.'); }
      updateRow_('Fahrer', d._row, vals);
    } else {
      if (vals.name.trim().toLowerCase()==='serhat') throw new Error('Serhat ist bereits der einzige Admin.');
      vals.id = nextId_('Fahrer'); vals.isAdmin=0; vals.pinHash = vals.pinHash || '';
      vals.sort = drivers_().reduce(function(m,d){ return Math.max(m, Number(d.sort)||0); }, 0) + 1;
      appendRowObj_('Fahrer', vals);
    }
    return {ok:true};
  },

  dispoOverview: function(args) {
    authAdmin_(args.token);
    var calOk=false, calName='';
    try { var cal=CalendarApp.getCalendarById('info@meckenheim-taxi.de'); if(cal){calOk=true;calName=cal.getName();} } catch(e) {}
    var sheetUrl=''; try { sheetUrl=ss_().getUrl(); } catch(e) {}
    var driveOk=false; try { driveOk=!!PropertiesService.getScriptProperties().getProperty('IMAGE_FOLDER_ID'); } catch(e) {}
    var clean=function(name){ return rows_(name).map(function(r){ var o={}; Object.keys(r).forEach(function(k){ if(k!=='_row') o[k]=r[k]; }); return o; }); };
    return {ok:true, version:APP_VERSION,
      connections:{calendar:{ok:calOk,name:calName||'info@meckenheim-taxi.de'},sheets:{ok:!!sheetUrl,url:sheetUrl},drive:{ok:driveOk}},
      customers:clean('Kunden'), billing:clean('Abrechnung'), signatures:clean('Unterschriften'), dmrz:clean('DMRZ'),
      signatureNotifications:clean('Unterschriften').filter(function(r){return !r.readAt||['offen','gesendet','PRÜFEN'].indexOf(String(r.status))>=0;}),
      calendar:{readOnly:true,id:'info@meckenheim-taxi.de',deleteInApp:false}};
  },
  customerSave: function(args) { authAdmin_(args.token); if(!String(args.name||'').trim()) throw new Error('Name fehlt.');
    const dupC = rows_('Kunden').some(function(r){ return String(r.name).trim().toLowerCase()===String(args.name).trim().toLowerCase() && String(r.area||'').trim().toLowerCase()===String(args.area||'').trim().toLowerCase(); });
    if (dupC) return {ok:false,error:'Kunde mit diesem Bereich existiert schon (keine Dublette).'};
    append_('Kunden',{name:String(args.name).slice(0,100),address:String(args.address||'').slice(0,200),phone:String(args.phone||'').slice(0,40),type:String(args.type||'').slice(0,40),area:String(args.area||'').slice(0,80),note:String(args.note||'').slice(0,300),updatedAt:Date.now()}); return {ok:true}; },
  billingSave: function(args) { authAdmin_(args.token); if(!String(args.customer||'').trim()) throw new Error('Kunde fehlt.');
    const dupB = rows_('Abrechnung').some(function(r){ return String(r.customer).trim().toLowerCase()===String(args.customer).trim().toLowerCase() && String(r.area||'')===String(args.area||'') && String(r.month||'')===String(args.month||'') && String(r.amount||'')===String(args.amount||''); });
    if (dupB) return {ok:false,error:'Diese Abrechnung existiert schon (keine Doppelabrechnung).'};
    append_('Abrechnung',{customer:String(args.customer).slice(0,100),area:String(args.area||'').slice(0,80),month:String(args.month||'').slice(0,20),amount:String(args.amount||'').slice(0,30),status:String(args.status||'offen').slice(0,40),note:String(args.note||'').slice(0,300),updatedAt:Date.now()}); return {ok:true}; },
  signatureSave: function(args) { authAdmin_(args.token); if(!String(args.customer||'').trim()) throw new Error('Kunde fehlt.');
    append_('Unterschriften',{customer:String(args.customer).slice(0,100),month:String(args.month||'').slice(0,20),status:String(args.status||'offen').slice(0,40),link:String(args.link||'').slice(0,500),note:String(args.note||'').slice(0,300),updatedAt:Date.now()}); return {ok:true}; },
  dmrzSave: function(args) { authAdmin_(args.token); if(!String(args.invoice||'').trim()) throw new Error('Rechnung fehlt.');
    const dupD = rows_('DMRZ').some(function(r){ return String(r.invoice).trim()===String(args.invoice).trim(); });
    if (dupD) return {ok:false,error:'Diese Rechnung/Korrektur existiert schon (kein Betrag doppelt).'};
    append_('DMRZ',{invoice:String(args.invoice).slice(0,60),original:String(args.original||'').slice(0,60),amount:String(args.amount||'').slice(0,30),status:String(args.status||'offen').slice(0,60),note:String(args.note||'').slice(0,400),updatedAt:Date.now()}); return {ok:true}; },
  recordDelete: function(args) { authAdmin_(args.token);
    const tables = {Kunden:1,Abrechnung:1,Unterschriften:1,DMRZ:1};
    if (!tables[args.table]) throw new Error('Bereich ungültig.');
    const row = rows_(args.table).filter(function(r){ return Number(r.id)===Number(args.id); })[0];
    if (!row) return {ok:false,error:'Eintrag nicht gefunden.'};
    deleteRow_(args.table, row._row); return {ok:true}; },

  calendarTrips: function(args) {
    authAdmin_(args.token);
    var cal=CalendarApp.getCalendarById('info@meckenheim-taxi.de');
    if(!cal) throw new Error('Betriebskalender info@meckenheim-taxi.de nicht erreichbar.');
    var from=args.from?new Date(args.from+'T00:00:00'):new Date(Date.now()-86400000);
    var to=args.to?new Date(args.to+'T23:59:59'):new Date(Date.now()+14*86400000);
    if(isNaN(from)||isNaN(to)||to<from)throw new Error('Zeitraum prüfen.');
    if(to-from>62*86400000)throw new Error('Maximal 62 Tage je Abruf.');
    var assign={};rows_('KalenderZuordnung').forEach(function(r){assign[String(r.eventId)]=r;});
    var events=cal.getEvents(from,to).map(function(ev){
      var id='';try{id=ev.getId();}catch(e){}
      var color='';try{color=ev.getColor();}catch(e){}
      var a=assign[id]||{};
      return {id:id,title:ev.getTitle(),start:ev.getStartTime().getTime(),end:ev.getEndTime().getTime(),
        allDay:ev.isAllDayEvent(),location:ev.getLocation()||'',description:String(ev.getDescription()||'').slice(0,2000),
        color:String(color||''),type:tripType_(ev.getTitle(),color),driverId:a.driverId===''?null:(a.driverId==null?null:Number(a.driverId)),
        assignmentStatus:a.status||'offen',assignmentNote:a.note||'',readOnly:true};
    }).sort(function(a,b){return a.start-b.start;});
    return {ok:true,readOnly:true,deleteInApp:false,calendar:'info@meckenheim-taxi.de',trips:events};
  },
  calendarAssign: function(args) {
    authAdmin_(args.token);
    if(!String(args.eventId||''))throw new Error('Kalenderfahrt fehlt.');
    var row=rows_('KalenderZuordnung').filter(function(r){return String(r.eventId)===String(args.eventId);})[0];
    var vals={eventId:String(args.eventId),driverId:args.driverId==null||args.driverId===''? '':Number(args.driverId),
      status:String(args.status||'zugeordnet').slice(0,40),note:String(args.note||'').slice(0,300),updatedAt:Date.now()};
    if(row)updateRow_('KalenderZuordnung',row._row,vals);else append_('KalenderZuordnung',vals);
    return {ok:true,readOnlyCalendar:true};
  },
  orderAssign: function(args) {
    authAdmin_(args.token);
    var o=rows_('Auftraege').filter(function(x){return Number(x.id)===Number(args.id);})[0];
    if(!o)return {ok:false,error:'Auftrag nicht gefunden.'};
    updateRow_('Auftraege',o._row,{driverId:args.driverId==null||args.driverId===''? '':Number(args.driverId)});
    return {ok:true};
  },
  trackControl: function(args) {
    var me=auth_(args.token);var isAdmin=Number(me.isAdmin)===1;
    var from=args.from?new Date(args.from+'T00:00:00').getTime():Date.now()-86400000;
    var to=args.to?new Date(args.to+'T23:59:59').getTime():Date.now();
    if(to-from>366*86400000)throw new Error('Maximal 12 Monate je Abruf.');
    var only=isAdmin?(args.driverId?Number(args.driverId):null):Number(me.id);
    var pts=rows_('Streckenpunkte').filter(function(r){return Number(r.at)>=from&&Number(r.at)<=to&&(!only||Number(r.driverId)===only);})
      .sort(function(a,b){return Number(a.at)-Number(b.at);});
    var by={};
    pts.forEach(function(r){
      var id=Number(r.driverId);if(!by[id])by[id]={driverId:id,points:0,distanceM:0,maxSpeedKmh:0,speedSum:0,speedN:0,last:null,days:{}};
      var b=by[id],day=berlinDay_(Number(r.at));if(!b.days[day])b.days[day]={day:day,points:0,distanceM:0,maxSpeedKmh:0};
      var d=b.days[day];b.points++;d.points++;
      if(b.last&&Number(r.at)-Number(b.last.at)<30*60000){var dist=haversineM_(Number(b.last.lat),Number(b.last.lng),Number(r.lat),Number(r.lng));if(dist<5000){b.distanceM+=dist;d.distanceM+=dist;}}
      var kmh=r.speed===''?0:Number(r.speed)*3.6;if(kmh>0&&kmh<220){b.maxSpeedKmh=Math.max(b.maxSpeedKmh,kmh);d.maxSpeedKmh=Math.max(d.maxSpeedKmh,kmh);b.speedSum+=kmh;b.speedN++;}
      b.last=r;
    });
    var names={};drivers_().forEach(function(d){names[d.id]=d.name;});
    var summary=Object.keys(by).map(function(id){var b=by[id];return{driverId:Number(id),driverName:names[id]||('Fahrer '+id),points:b.points,
      distanceKm:Math.round(b.distanceM/10)/100,maxSpeedKmh:Math.round(b.maxSpeedKmh),avgSpeedKmh:b.speedN?Math.round(b.speedSum/b.speedN):0,
      days:Object.keys(b.days).sort().map(function(k){var d=b.days[k];return{day:d.day,points:d.points,distanceKm:Math.round(d.distanceM/10)/100,maxSpeedKmh:Math.round(d.maxSpeedKmh)};})};});
    var step=Math.max(1,Math.ceil(pts.length/2000));
    var sampled=pts.filter(function(_,i){return i%step===0;}).map(function(r){return{driverId:Number(r.driverId),lat:Number(r.lat),lng:Number(r.lng),speedKmh:r.speed===''?null:Math.round(Number(r.speed)*3.6),at:Number(r.at)};});
    return {ok:true,from:from,to:to,summary:summary,points:sampled,totalPoints:pts.length};
  },
  signatureUpdate: function(args) {
    authAdmin_(args.token);
    var row=args.id?rows_('Unterschriften').filter(function(r){return Number(r.id)===Number(args.id);})[0]:null;
    if(!row&&args.customer&&args.month)row=rows_('Unterschriften').filter(function(r){return String(r.customer)===String(args.customer)&&String(r.month)===String(args.month);})[0];
    var vals={customer:String(args.customer||(row&&row.customer)||'').slice(0,100),month:String(args.month||(row&&row.month)||'').slice(0,20),
      status:String(args.status||(row&&row.status)||'offen').slice(0,40),link:String(args.link!=null?args.link:(row&&row.link)||'').slice(0,500),
      note:String(args.note!=null?args.note:(row&&row.note)||'').slice(0,300),updatedAt:Date.now(),
      notifiedAt:args.notified?Date.now():((row&&row.notifiedAt)||''),readAt:args.read?Date.now():((row&&row.readAt)||''),
      driverId:args.driverId==null?((row&&row.driverId)||''):Number(args.driverId)};
    if(!vals.customer)throw new Error('Kunde fehlt.');
    if(row)updateRow_('Unterschriften',row._row,vals);else append_('Unterschriften',vals);
    return {ok:true};
  },
  exportCsv: function(args) {
    const me = auth_(args.token);
    const month = String(args.month||'');
    const from = String(args.from || (month + '-01'));
    const to = String(args.to || '9999-12-31');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error('Zeitraum ungültig.');
    const maxFrom = Utilities.formatDate(new Date(Date.now()-731*86400000), TZ, 'yyyy-MM-dd');
    if (from < maxFrom) throw new Error('Export maximal 2 Jahre.');
    const onlyDriver = Number(me.isAdmin)===1 ? (args.driverId?Number(args.driverId):null) : Number(me.id);
    const all = drivers_();
    const lines = ['Fahrer;Wagen;Datum;Ereignis;Zeit'];
    rows_('Schicht').sort(function(a,b){return Number(a.at)-Number(b.at);}).forEach(function(e){
      const day = Utilities.formatDate(new Date(Number(e.at)), TZ, 'yyyy-MM-dd');
      if (day < from || day > to) return; if (onlyDriver && Number(e.driverId)!==onlyDriver) return;
      const d = all.filter(function(x){return Number(x.id)===Number(e.driverId);})[0];
      const label = {start:'Start',pause:'Pause',resume:'Weiter',end:'Ende'}[e.type] || e.type;
      const csvCell = function(v){ return '"' + String(v == null ? '' : v).replace(/"/g,'""') + '"'; };
      lines.push([d?d.name:e.driverId, d?d.vehicle:'', day, label,
        Utilities.formatDate(new Date(Number(e.at)), TZ, 'dd.MM.yyyy HH:mm:ss')].map(csvCell).join(';'));
    });
    return {csv:'\uFEFF' + lines.join('\n'), filename:'arbeitszeiten-' + from + '_' + to + '.csv'};
  }
};
