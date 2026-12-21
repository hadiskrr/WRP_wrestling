'use strict';
/* WRP — tableau de bord PC
   Auth Firebase, session persistante, WebRTC, squelettes IA reçus par RTDB. */

const DB = firebase.database(), FA = firebase.auth(), FS = firebase.firestore();
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const icon = n => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true'); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', 'icons.svg#i-' + n); s.appendChild(u); return s; };

// ── Réglages ──
const CFG_KEY = 'wrp_cfg5';
const ACCENTS = [['124 111 255', '#7c6fff'], ['37 99 235', '#2563eb'], ['5 150 105', '#059669'], ['220 38 38', '#dc2626'], ['217 119 6', '#d97706']];
let cfg = { duration: 180, pause: 30, threshold: 10, tts: true, sound: true, zone: true, matSz: 75, mat: false, skel: true, accent: 0 };
try { Object.assign(cfg, JSON.parse(localStorage.getItem(CFG_KEY) || '{}')); } catch (_) { /* réglages corrompus : défauts */ }
const saveCfg = () => localStorage.setItem(CFG_KEY, JSON.stringify(cfg));

// ── État du match ──
const S = { sid: null, mid: null, disc: 'libre', r: 0, b: 0, fr: 0, fb: 0, period: 1, left: cfg.duration * 1000, running: false, over: false, endsAt: 0, evts: [] };
const NAME = { r: 'Rouge', b: 'Bleu' }, OPP = { r: 'b', b: 'r' }, FR = { r: 'rouge', b: 'bleu' };
let tickId = null, breakId = null, passivId = null, passivSec = 0, lastSec = -1;
const remaining = () => S.running ? Math.max(0, S.endsAt - Date.now()) : S.left;

// ── Anti double clic ──
const _ts = {};
function allow(k, ms = 350) { const n = Date.now(); if (n - (_ts[k] || 0) < ms) return false; _ts[k] = n; return true; }

// ═══ Interface : toasts et journal (jamais d'innerHTML avec du texte saisi) ═══
const TOAST_ICON = { ok: 'check', err: 'alert', warn: 'info', info: 'bolt' };
const TOAST_COLOR = { ok: 'bg-green/15 text-green', err: 'bg-red/15 text-red', warn: 'bg-amber/15 text-amber', info: 'bg-accent/20 text-accent' };
function toast(title, sub, type = 'ok') {
  const t = el('div', 'flex min-w-52 max-w-72 items-center gap-2.5 rounded-md border border-line bg-raised px-3.5 py-2.5 shadow-pop');
  const ic = el('div', 'grid size-7 shrink-0 place-items-center rounded-sm ' + TOAST_COLOR[type]); ic.appendChild(icon(TOAST_ICON[type]));
  const body = el('div'); body.append(el('strong', 'block text-[13px]', title)); if (sub) body.append(el('span', 'text-[11px] text-mute', sub));
  t.append(ic, body);
  $('toasts').prepend(t);
  setTimeout(() => { t.style.transition = 'opacity .3s'; t.style.opacity = '0'; setTimeout(() => t.remove(), 300); }, 4000);
}
const EVT_BORDER = { r: 'border-red', b: 'border-blue', f: 'border-amber text-amber', s: 'border-accent text-accent' };
function addEvt(type, txt) {
  const row = el('div', 'flex items-center justify-between rounded-sm border-l-[3px] bg-white/[.03] px-2 py-1 text-[11px] ' + EVT_BORDER[type]);
  row.append(el('span', '', txt), el('span', 'ml-1.5 shrink-0 text-[10px] text-dim', new Date().toLocaleTimeString('fr-FR')));
  const l = $('elog'); l.prepend(row);
  while (l.children.length > 80) l.lastChild.remove();
}
function beep(f = 660, dur = .1) {
  if (!cfg.sound) return;
  try {
    const c = new (window.AudioContext || window.webkitAudioContext)(), o = c.createOscillator(), g = c.createGain();
    o.connect(g); g.connect(c.destination); o.frequency.value = f;
    g.gain.setValueAtTime(.07, c.currentTime); g.gain.exponentialRampToValueAtTime(.001, c.currentTime + dur);
    o.start(); o.stop(c.currentTime + dur); o.onended = () => c.close();
  } catch (_) { /* audio bloqué par le navigateur */ }
}

// ═══ Connexion ═══
let registering = false;
const authErr = m => { $('auth-err').textContent = m; };
const AUTH_MSG = { 'auth/user-not-found': 'Aucun compte avec cet email.', 'auth/wrong-password': 'Mot de passe incorrect.', 'auth/invalid-credential': 'Identifiants incorrects.', 'auth/email-already-in-use': 'Email déjà utilisé.', 'auth/weak-password': 'Mot de passe trop court.', 'auth/too-many-requests': 'Trop de tentatives. Réessayez plus tard.', 'auth/popup-closed-by-user': '' };
$('auth-switch').onclick = () => {
  registering = !registering;
  $('btn-auth').textContent = registering ? 'Créer le compte' : 'Se connecter';
  $('auth-switch').textContent = registering ? 'Se connecter' : 'Créer un compte';
  $('a-pw').autocomplete = registering ? 'new-password' : 'current-password';
  authErr('');
};
$('auth-form').onsubmit = e => {
  e.preventDefault();
  const em = $('a-em').value.trim(), pw = $('a-pw').value;
  $('btn-auth').disabled = true;
  (registering ? FA.createUserWithEmailAndPassword(em, pw) : FA.signInWithEmailAndPassword(em, pw))
    .catch(err => authErr(AUTH_MSG[err.code] ?? err.message))
    .finally(() => { $('btn-auth').disabled = false; });
};
$('btn-google').onclick = () => FA.signInWithPopup(new firebase.auth.GoogleAuthProvider()).catch(err => authErr(AUTH_MSG[err.code] ?? err.message));
$('btn-logout').onclick = () => { if (confirm('Se déconnecter ?')) FA.signOut(); };

FA.onAuthStateChanged(u => {
  $('boot')?.remove();
  if (u) WRP.log('auth', 'arbitre connecté');
  $('auth').style.display = u ? 'none' : 'grid';
  $('app').style.display = u ? 'flex' : 'none';
  if (!u) return;
  const nm = u.displayName || u.email.split('@')[0];
  $('tb-name').textContent = nm;
  const av = $('tb-av');
  if (u.photoURL) { const im = el('img', 'size-full object-cover'); im.src = u.photoURL; im.alt = ''; av.textContent = ''; av.append(im); }
  else av.textContent = nm[0].toUpperCase();
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem('wrp_s5_' + u.uid) || 'null'); } catch (_) { /* ignoré */ }
  if (saved) restoreSession(saved).catch(() => localStorage.removeItem('wrp_s5_' + u.uid));
  setDisc(S.disc);
  layoutBubble();
});

WRP.onAdmin(adm => $('admin-link').classList.toggle('!hidden', !adm));

// ═══ Session ═══
function saveS() {
  const u = FA.currentUser; if (!u) return;
  localStorage.setItem('wrp_s5_' + u.uid, JSON.stringify({ sid: S.sid, mid: S.mid, disc: S.disc, r: S.r, b: S.b, fr: S.fr, fb: S.fb, period: S.period, left: remaining(), over: S.over, evts: S.evts }));
}
async function restoreSession(s) {
  if (!s.sid || !s.mid) return;
  const snap = await DB.ref('sessions/' + s.sid + '/status').once('value');
  if (!snap.exists() || snap.val() === 'finished') return;
  Object.assign(S, { sid: s.sid, mid: s.mid, disc: s.disc || 'libre', r: s.r || 0, b: s.b || 0, fr: s.fr || 0, fb: s.fb || 0, period: s.period || 1, left: s.left ?? cfg.duration * 1000, over: !!s.over, running: false, evts: s.evts || [] });
  openSession();
  addEvt('s', 'Session restaurée ' + S.sid);
  toast('Session restaurée', 'Page rechargée', 'ok');
}
const genId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(36).padStart(2, '0')).join('').toUpperCase().slice(0, 8);

async function newSession() {
  if (!FA.currentUser) return;
  if (S.sid && !confirm('Remplacer la session en cours ?')) return;
  $('btn-new').disabled = true;
  try {
    if (S.sid) DB.ref('sessions/' + S.sid).update({ status: 'finished' }).catch(() => {});
    const sid = genId();
    await DB.ref('sessions/' + sid).set({ sid, disc: S.disc, status: 'waiting', hostUID: FA.currentUser.uid, createdAt: firebase.database.ServerValue.TIMESTAMP });
    const ref = await FS.collection('matches').add({ sid, disc: S.disc, hostUID: FA.currentUser.uid, redName: $('nm-r').value, blueName: $('nm-b').value, scoreRed: 0, scoreBlue: 0, result: 'pending', createdAt: firebase.firestore.FieldValue.serverTimestamp() });
    clearTimers(); stopPassiv();
    Object.assign(S, { sid, mid: ref.id, r: 0, b: 0, fr: 0, fb: 0, period: 1, left: cfg.duration * 1000, running: false, over: false, evts: [] });
    $('winner-area').textContent = '';
    openSession();
    addEvt('s', 'Session créée · ' + S.disc);
    WRP.log('info', 'session créée · ' + S.disc, sid);
    toast('Session créée', 'Scannez le QR code', 'ok');
  } catch (e) { console.error(e); WRP.log('error', 'session : ' + e.message); toast('Erreur', e.message, 'err'); }
  $('btn-new').disabled = false;
}
// Branche l'interface sur la session courante (création ou restauration)
function openSession() {
  setDisc(S.disc);
  $('sess-chip').style.display = 'flex'; $('sess-id').textContent = S.sid;
  genQR(APP_URL + 'phone.html?session=' + S.sid);
  unsubAll(); subPhones(); subWebRTC();
  if (ttsOff) ttsOff(); ttsOff = startTTS(S.sid);
  render(); saveS();
}
const APP_URL = location.origin + location.pathname.replace(/[^/]*$/, '');
function genQR(url) { const b = $('qr-box'); b.textContent = ''; new QRCode(b, { text: url, width: 128, height: 128, colorDark: '#000', colorLight: '#fff', correctLevel: QRCode.CorrectLevel.M }); }

// ═══ Téléphones ═══
let clockOffset = 0, lastPhones = {};
DB.ref('.info/serverTimeOffset').on('value', s => { clockOffset = s.val() || 0; });
const camIdx = role => Math.max(0, Math.min(3, (parseInt(String(role).replace('camera_', ''), 10) || 1) - 1));
let phRef = null, phFn = null, phTimer = null;
function subPhones() {
  phRef = DB.ref('sessions/' + S.sid + '/phones');
  phFn = phRef.on('value', s => { lastPhones = s.val() || {}; renderPhones(); });
  clearInterval(phTimer); phTimer = setInterval(renderPhones, 5000); // l'état "en ligne" dépend de l'heure
}
function renderPhones() {
  const list = $('plist'); list.textContent = '';
  const rows = Object.entries(lastPhones).sort((a, b) => String(a[1].role).localeCompare(String(b[1].role)));
  if (!rows.length) { const r = el('div', 'rounded-sm bg-white/[.03] px-2 py-1.5 text-[11px] text-dim', 'En attente de caméras…'); list.append(r); }
  const live = new Set();
  for (const [, p] of rows) {
    const on = !!p.lastPing && (Date.now() + clockOffset - p.lastPing < 12000);
    if (on) live.add(camIdx(p.role));
    const r = el('div', 'flex items-center gap-2 rounded-sm border px-2 py-1.5 text-[11px] ' + (on ? 'border-green/20 bg-green/10 text-ink' : 'border-transparent bg-white/[.03] text-dim'));
    r.append(icon('phone'), el('span', '', String(p.role || '').replace('camera_', 'Caméra ')), el('span', 'ml-auto size-1.5 rounded-full ' + (on ? 'bg-green' : 'bg-dim')));
    list.append(r);
  }
  document.querySelectorAll('.vcell').forEach((c, i) => c.classList.toggle('!border-green/40', live.has(i)));
}

// ═══ Grille vidéo ═══
const CAM_NAMES = ['Face', 'Côté', 'Dessus', 'Arrière'];
const cells = [];  // { root, ph, ring, badge, cvs, ctx, role, ro }
(function buildGrid() {
  const g = $('vgrid');
  for (let i = 0; i < 4; i++) {
    const root = el('div', 'vcell group relative flex aspect-video cursor-pointer items-center justify-center overflow-hidden rounded-md border-[1.5px] border-line bg-raised transition-colors duration-fast hover:border-accent/40 lg:aspect-auto');
    root.setAttribute('role', 'button'); root.tabIndex = 0; root.setAttribute('aria-label', 'Caméra ' + (i + 1));
    const ph = el('div', 'skeleton absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-dim');
    const ic = icon('camera'); ic.setAttribute('class', 'i i-lg'); ph.append(ic, el('div', 'text-xs font-semibold', `Caméra ${i + 1} — ${CAM_NAMES[i]}`), el('div', 'text-[10px]', 'En attente…'));
    const ring = el('div', 'pointer-events-none absolute left-1/2 top-1/2 z-[3] hidden -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-dashed border-white/50');
    ring.style.width = ring.style.height = cfg.matSz + '%';
    const zone = el('div', 'absolute left-1/2 top-2 z-[6] hidden -translate-x-1/2 items-center gap-1 rounded-full bg-red px-2.5 py-0.5 text-[10px] font-extrabold text-white'); zone.append(icon('alert'), document.createTextNode('HORS TAPIS'));
    const solo = el('button', 'absolute right-2 top-2 z-[5] rounded-sm border border-white/15 bg-black/60 px-2 py-1 text-[10px] font-bold opacity-0 backdrop-blur transition-opacity duration-fast focus-visible:opacity-100 group-hover:opacity-100', 'Seule');
    solo.onclick = e => { e.stopPropagation(); setFeatured(i); };
    root.append(ph, ring, zone, solo);
    root.onclick = () => setFeatured(i);
    root.onkeydown = e => { if (e.target === root && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setFeatured(i); } };
    g.append(root);
    cells.push({ root, ph, ring, zone, on: false });
  }
})();

function mountStream(idx, stream, role) {
  const c = cells[idx]; clearCell(idx, true);
  const vid = el('video'); vid.autoplay = vid.playsInline = vid.muted = true; vid.className = 'absolute inset-0 size-full object-cover'; vid.srcObject = stream;
  const cvs = el('canvas', 'pointer-events-none absolute inset-0 z-[2] size-full');
  const badge = el('div', 'absolute bottom-2 left-2 z-[5] flex items-center gap-1.5 rounded-full border border-white/10 bg-black/60 px-2.5 py-0.5 text-[10px] font-semibold backdrop-blur');
  badge.append(el('span', 'size-[5px] rounded-full bg-green blink'), document.createTextNode(role.replace('camera_', 'Caméra ')));
  c.root.prepend(vid, cvs); c.root.append(badge);
  c.ph.classList.add('!hidden'); c.vid = vid; c.cvs = cvs; c.ctx = cvs.getContext('2d'); c.badge = badge; c.role = role;
  const fit = () => { cvs.width = c.root.clientWidth; cvs.height = c.root.clientHeight; };
  c.ro = new ResizeObserver(fit); c.ro.observe(c.root); fit();
  vid.play().catch(() => {});
  subPoses(idx, role);
  toast('Caméra connectée', role.replace('camera_', 'Caméra '), 'ok'); addEvt('s', role + ' — flux reçu');
}
function clearCell(idx, keepSub) {
  const c = cells[idx];
  if (c.ro) c.ro.disconnect();
  if (c.poseRef && !keepSub) { c.poseRef.off('value', c.poseFn); c.poseRef = null; }
  [c.vid, c.cvs, c.badge].forEach(n => n && n.remove());
  c.vid = c.cvs = c.ctx = c.badge = c.ro = null;
  c.ph.classList.remove('!hidden'); setZone(idx, false);
}

// ═══ Squelettes IA (landmarks reçus depuis les téléphones) ═══
const CONN = [[0, 1], [1, 2], [2, 3], [3, 7], [0, 4], [4, 5], [5, 6], [6, 8], [9, 10], [11, 12], [11, 13], [13, 15], [15, 17], [17, 19], [12, 14], [14, 16], [16, 18], [18, 20], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [27, 29], [29, 31], [24, 26], [26, 28], [28, 30], [30, 32]];
const SKEL_COLORS = ['#ff6b5b', '#5badff', '#6bff9e', '#ffb84d'];
const vis = l => l && (l.v ?? l.visibility ?? 0);
function subPoses(idx, role) {
  const c = cells[idx];
  if (c.poseRef) c.poseRef.off('value', c.poseFn);
  c.poseRef = DB.ref('sessions/' + S.sid + '/poses/' + role);
  c.poseFn = c.poseRef.on('value', snap => {
    const d = snap.val(); if (!d || !d.landmarks || !c.ctx) return;
    if (cfg.skel) drawSkel(c.ctx, d.landmarks, c.cvs.width, c.cvs.height, idx, c.vid); else c.ctx.clearRect(0, 0, c.cvs.width, c.cvs.height);
    if (cfg.zone) detectZone(idx, d.landmarks);
  });
}
function drawSkel(ctx, lms, W, H, idx, vid) {
  ctx.clearRect(0, 0, W, H);
  if (!lms.length || !vid.videoWidth) return;
  // object-cover rogne la vidéo : même échelle pour les points
  const sc = Math.max(W / vid.videoWidth, H / vid.videoHeight), ox = (W - vid.videoWidth * sc) / 2, oy = (H - vid.videoHeight * sc) / 2;
  const X = l => l.x * vid.videoWidth * sc + ox, Y = l => l.y * vid.videoHeight * sc + oy;
  const color = SKEL_COLORS[idx % 4], MIN = .4;
  ctx.save(); ctx.lineWidth = Math.max(2, W / 170); ctx.lineCap = ctx.lineJoin = 'round'; ctx.strokeStyle = color; ctx.globalAlpha = .85;
  ctx.beginPath();
  for (const [a, b] of CONN) {
    const A = lms[a], B = lms[b];
    if (!A || !B || vis(A) < MIN || vis(B) < MIN) continue;
    ctx.moveTo(X(A), Y(A)); ctx.lineTo(X(B), Y(B));
  }
  ctx.stroke(); ctx.globalAlpha = 1;
  const jr = Math.max(3, W / 80);
  for (const l of lms) {
    if (!l || vis(l) < MIN) continue;
    ctx.beginPath(); ctx.arc(X(l), Y(l), jr * .5, 0, 6.2832); ctx.fillStyle = '#fff'; ctx.fill();
  }
  ctx.restore();
}
function detectZone(idx, lms) {
  const R = cfg.matSz / 200;
  setZone(idx, [27, 28, 29, 30].some(i => lms[i] && vis(lms[i]) >= .4 && Math.hypot(lms[i].x - .5, lms[i].y - .5) > R));
}
function setZone(i, on) {
  const c = cells[i]; if (c.on === on) return; c.on = on;
  c.root.classList.toggle('!border-red', on); c.root.classList.toggle('blink', on);
  c.zone.classList.toggle('hidden', !on); c.zone.classList.toggle('flex', on);
  if (on) { beep(880, .07); toast('Hors tapis', 'Caméra ' + (i + 1), 'err'); addEvt('f', 'Hors tapis · caméra ' + (i + 1)); }
}

// ═══ WebRTC (les téléphones envoient, le PC reçoit) ═══
const ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] }; // shortcut: STUN seul, ajouter un TURN si le Wi-Fi du club bloque le pair-à-pair
const peers = {};
let rtcRef = null, rtcAdd = null, rtcChg = null;
function subWebRTC() {
  rtcRef = DB.ref('sessions/' + S.sid + '/webrtc');
  rtcAdd = rtcRef.on('child_added', s => { const d = s.val(); if (d && d.offer && !peers[s.key]) handleOffer(s.key, d.offer, d.role || 'camera_1'); });
  rtcChg = rtcRef.on('child_changed', s => {
    const d = s.val(), p = peers[s.key]; if (!d || !d.offer) return;
    if (!p || ['failed', 'closed', 'disconnected'].includes(p.pc.connectionState)) { closePeer(s.key); handleOffer(s.key, d.offer, d.role || 'camera_1'); }
  });
}
function closePeer(id) { const p = peers[id]; if (!p) return; p.off(); try { p.pc.close(); } catch (_) { /* déjà fermé */ } delete peers[id]; }
async function handleOffer(devId, offerJson, role) {
  const pc = new RTCPeerConnection(ICE), q = [], base = 'sessions/' + S.sid + '/webrtc/' + devId;
  const iceRef = DB.ref(base + '/phone_ice');
  const fn = iceRef.on('child_added', s => { if (!s.val()) return; const c = new RTCIceCandidate(JSON.parse(s.val())); if (pc.remoteDescription) pc.addIceCandidate(c).catch(() => {}); else q.push(c); });
  peers[devId] = { pc, off: () => iceRef.off('child_added', fn) };
  const idx = camIdx(role);
  pc.ontrack = e => { if (e.streams[0]) mountStream(idx, e.streams[0], role); };
  pc.onicecandidate = e => { if (e.candidate) DB.ref(base + '/pc_ice').push(JSON.stringify(e.candidate.toJSON())).catch(() => {}); };
  pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(pc.connectionState)) { closePeer(devId); clearCell(idx); } };
  try {
    await pc.setRemoteDescription(new RTCSessionDescription(JSON.parse(offerJson)));
    for (const c of q) await pc.addIceCandidate(c).catch(() => {});
    q.length = 0;
    const ans = await pc.createAnswer(); await pc.setLocalDescription(ans);
    await DB.ref(base + '/answer').set(JSON.stringify({ type: ans.type, sdp: ans.sdp }));
  } catch (e) { console.error('[WebRTC]', e); closePeer(devId); }
}
function unsubAll() {
  if (phRef) phRef.off('value', phFn);
  if (rtcRef) { rtcRef.off('child_added', rtcAdd); rtcRef.off('child_changed', rtcChg); }
  Object.keys(peers).forEach(closePeer);
  cells.forEach((_, i) => clearCell(i));
}

// ═══ Disposition, tapis, squelettes ═══
let layout = 4;
const GRID = { 4: 'grid-cols-2 grid-rows-2', 2: 'grid-cols-2', 1: 'grid-cols-1' };
function setLayout(n, only) {
  layout = n;
  $('vgrid').className = $('vgrid').className.replace(/grid-cols-\d|grid-rows-\d/g, '').trim() + ' ' + GRID[n];
  document.querySelectorAll('#layout button').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.n === n)));
  cells.forEach((c, i) => { c.root.classList.toggle('!hidden', n === 4 ? false : n === 2 ? i > 1 : i !== (only ?? 0)); });
}
const setFeatured = i => setLayout(1, i);
document.querySelectorAll('#layout button').forEach(b => { b.onclick = () => setLayout(+b.dataset.n); });
function setMat(on) {
  cfg.mat = on; saveCfg();
  cells.forEach(c => { c.ring.classList.toggle('hidden', !on); c.ring.classList.toggle('block', on); });
  $('mat-btn').setAttribute('aria-pressed', String(on));
}
function setSkel(on) {
  cfg.skel = on; saveCfg();
  $('skel-btn').setAttribute('aria-pressed', String(on));
  if (!on) cells.forEach(c => c.ctx && c.ctx.clearRect(0, 0, c.cvs.width, c.cvs.height));
  if (S.sid) DB.ref('sessions/' + S.sid + '/config').update({ showSkeletons: on }).catch(() => {});
}
$('mat-btn').onclick = () => setMat(!cfg.mat);
$('skel-btn').onclick = () => setSkel(!cfg.skel);

// ═══ Chrono et match ═══
let disc;
function layoutBubble() { if (!disc) disc = WCM.bubbleNav($('disc'), { onChange: b => setDisc(b.dataset.d, true) }); }
function setDisc(d, fromTab) {
  S.disc = d; cfg.threshold = d === 'libre' ? 10 : 8; // shortcut: seuils fixes, à rendre éditables par discipline si le règlement change
  document.querySelector('[data-n=threshold]').value = cfg.threshold;
  if (!fromTab && disc) disc.select([...document.querySelectorAll('#disc button')].findIndex(b => b.dataset.d === d));
  if (S.sid) saveS();
}
function clearTimers() { clearInterval(tickId); tickId = null; clearTimeout(breakId); breakId = null; }
function startMatch() {
  if (S.running || S.over || !S.sid) return;
  clearTimeout(breakId); breakId = null;
  S.running = true; S.endsAt = Date.now() + S.left;
  tickId = setInterval(tick, 200);
  DB.ref('sessions/' + S.sid).update({ status: 'active', startAt: Date.now() }).catch(() => {});
  render(); saveS(); addEvt('s', 'Match démarré'); beep(440);
}
function pauseMatch() {
  if (!S.running) return;
  S.left = remaining(); S.running = false; clearTimers();
  DB.ref('sessions/' + S.sid).update({ status: 'paused' }).catch(() => {});
  syncDB(true); render(); saveS(); addEvt('s', 'Pause');
}
function resetMatch() {
  if (!confirm('Réinitialiser le match ?')) return;
  clearTimers(); stopPassiv();
  Object.assign(S, { r: 0, b: 0, fr: 0, fb: 0, period: 1, left: cfg.duration * 1000, running: false, over: false, evts: [] });
  $('winner-area').textContent = '';
  if (S.sid) DB.ref('sessions/' + S.sid).update({ status: 'waiting' }).catch(() => {});
  syncDB(true); render(); saveS(); addEvt('s', 'Match réinitialisé');
}
function tick() {
  const sec = Math.ceil(remaining() / 1000);
  if (sec !== lastSec) { lastSec = sec; renderClock(); if (sec % 5 === 0 || sec <= 10) syncDB(); }
  if (remaining() <= 0) endPeriod();
}
function endPeriod() {
  S.running = false; S.left = 0; clearTimers();
  broadTTS({ type: 'period_end' });
  if (S.period === 1) {
    S.period = 2; S.left = cfg.duration * 1000;
    render(); saveS(); addEvt('s', `Fin de la période 1 · pause de ${cfg.pause} s`); toast('Période 2', `Reprise dans ${cfg.pause} s`, 'warn');
    breakId = setTimeout(startMatch, cfg.pause * 1000);
  } else endMatch();
}
function endMatch(forced) {
  clearTimers(); S.over = true; S.running = false; S.left = remaining();
  let w = 'draw';
  if (forced) w = forced;
  else if (S.r !== S.b) w = S.r > S.b ? 'r' : 'b';
  else { // égalité : plus grosse action, puis moins de fautes, puis dernier point
    const best = a => S.evts.filter(e => e.a === a).reduce((m, e) => Math.max(m, e.pts), 0);
    if (best('r') !== best('b')) w = best('r') > best('b') ? 'r' : 'b';
    else if (S.fr !== S.fb) w = S.fr < S.fb ? 'r' : 'b';
    else w = S.evts.length ? S.evts[S.evts.length - 1].a : 'draw';
  }
  const label = w === 'draw' ? 'Égalité' : 'Victoire ' + NAME[w].toLowerCase();
  WRP.log('match', label + ' ' + S.r + '-' + S.b, S.sid);
  const pill = el('div', 'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-extrabold uppercase tracking-wide ' + ({ r: 'border-red/30 bg-red/15 text-red', b: 'border-blue/30 bg-blue/15 text-blue', draw: 'border-accent/30 bg-accent/15 text-accent' })[w]);
  pill.append(icon('trophy'), document.createTextNode(label));
  $('winner-area').replaceChildren(pill);
  broadTTS({ type: 'match_end', winner: w === 'draw' ? 'egal' : FR[w] });
  if (S.mid) FS.collection('matches').doc(S.mid).update({ result: w, scoreRed: S.r, scoreBlue: S.b, foulsRed: S.fr, foulsBlue: S.fb, events: S.evts, endAt: firebase.firestore.FieldValue.serverTimestamp() }).catch(() => {});
  stopPassiv(); syncDB(true); render(); saveS();
  addEvt(w === 'draw' ? 's' : w, label); toast(label, '', 'warn');
}

// ═══ Points, tombé, sanctions ═══
function addScore(a, pts, tech, silent) {
  if (S.over || !S.sid || (!silent && !allow('sc_' + a))) return;
  S[a] += pts;
  S.evts.push({ a, pts, tech, ts: Date.now() / 1000, period: S.period });
  const n = $('score-' + a); n.classList.remove('pop'); void n.offsetWidth; n.classList.add('pop');
  render(); syncDB(true); saveS();
  addEvt(a, `+${pts} · ${NAME[a]} · ${tech}`);
  if (!silent) { toast(`+${pts} point${pts > 1 ? 's' : ''}`, `${NAME[a]} · ${tech}`, 'info'); broadTTS({ type: 'score', athlete: FR[a], points: pts, technique: tech }); beep(); }
  if (Math.abs(S.r - S.b) >= cfg.threshold) endMatch();
}
let pendingPin = null;
function askPin(a) {
  if (S.over || !S.sid) return;
  pendingPin = a;
  const nm = $('nm-' + a).value || NAME[a];
  $('pin-title').lastChild.textContent = 'Tombé ' + FR[a];
  $('pin-desc').textContent = `Confirmer le tombé de ${nm}. Le match se termine tout de suite.`;
  $('pin-ok').className = 'btn flex-1 text-white hover:brightness-110 ' + (a === 'b' ? 'bg-blue' : 'bg-red');
  $('pin-modal').showModal();
}
$('pin-modal').addEventListener('close', () => {
  const a = pendingPin; pendingPin = null;
  if ($('pin-modal').returnValue !== 'ok' || !a || S.over) return;
  S[a] += 10; S.evts.push({ a, pts: 10, tech: 'pin', ts: Date.now() / 1000, period: S.period });
  addEvt('f', 'Tombé ' + NAME[a]); toast('Tombé', 'Victoire ' + FR[a], 'warn');
  broadTTS({ type: 'pin', athlete: FR[a] }); beep(880, .14);
  endMatch(a); // le tombé gagne, même si l'adversaire menait aux points
});
function applyFoul(a) {
  if (S.over || !S.sid || !allow('fl_' + a)) return;
  S['f' + a]++;
  addScore(OPP[a], 1, 'pénalité', true);
  if (S.over) return;
  addEvt('f', 'Faute ' + NAME[a]); toast('Faute ' + FR[a], '+1 point ' + FR[OPP[a]], 'err'); beep(520);
  broadTTS({ type: 'foul', athlete: FR[a], opponent: FR[OPP[a]] });
  renderFouls();
}
function applyPassiv(a) {
  if (S.over || !S.sid) return;
  stopPassiv(); passivSec = 0;
  $('passiv-box').classList.remove('hidden');
  $('passiv-lbl').textContent = 'Passivité ' + FR[a]; $('passiv-t').textContent = '0 s'; $('passiv-fill').style.width = '0%';
  broadTTS({ type: 'passivity_warning', athlete: FR[a] }); addEvt('f', 'Passivité ' + NAME[a]);
  passivId = setInterval(() => {
    if (!S.running) return; // le chrono de passivité suit le chrono du match
    passivSec++;
    $('passiv-t').textContent = passivSec + ' s'; $('passiv-fill').style.width = Math.min(100, passivSec / 30 * 100) + '%';
    if (passivSec >= 30) { stopPassiv(); addScore(OPP[a], 1, 'passivité', true); broadTTS({ type: 'passivity_point', athlete: FR[OPP[a]] }); }
  }, 1000);
}
function stopPassiv() { clearInterval(passivId); passivId = null; $('passiv-box').classList.add('hidden'); }

// ═══ Affichage ═══
function renderFouls() {
  for (const a of ['r', 'b']) {
    const f = S['f' + a], box = $('fps-' + a); box.textContent = '';
    for (let i = 0; i < Math.max(3, f); i++) box.append(el('i', 'size-2 rounded-full border-[1.5px] ' + (i < f ? (a === 'r' ? 'border-red bg-red' : 'border-blue bg-blue') : 'border-dim/60')));
  }
}
function renderClock() {
  const sec = Math.ceil(remaining() / 1000), c = $('chrono');
  c.textContent = Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  c.classList.toggle('text-red', sec <= 30 && S.running); c.classList.toggle('blink', sec <= 30 && S.running);
  c.classList.toggle('text-dim', !S.running && !S.over); c.classList.toggle('text-ink', S.running || S.over);
}
function render() {
  $('score-r').textContent = S.r; $('score-b').textContent = S.b;
  renderFouls(); renderClock(); lastSec = -1;
  $('sh-r').classList.toggle('bg-red/10', S.r > S.b); $('sh-b').classList.toggle('bg-blue/10', S.b > S.r);
  $('pd2').classList.toggle('bg-accent', S.period === 2); $('pd2').classList.toggle('bg-dim', S.period !== 2);
  $('period-lbl').textContent = 'Période ' + S.period;
  $('btn-start').disabled = S.running || S.over || !S.sid;
  $('btn-pause').disabled = !S.running;
}
let lastSync = 0, syncTimer = null;
function syncDB(force) {
  if (!S.mid) return;
  const push = () => { lastSync = Date.now(); DB.ref('matches/' + S.mid + '/liveState').set({ scoreRed: S.r, scoreBlue: S.b, foulsRed: S.fr, foulsBlue: S.fb, period: S.period, chronoSeconds: Math.ceil(remaining() / 1000), running: S.running, over: S.over, updatedAt: Date.now() }).catch(() => {}); };
  clearTimeout(syncTimer);
  if (force || Date.now() - lastSync >= 120) push(); else syncTimer = setTimeout(push, 120); // l'écriture retardée garde le dernier état
}

// ═══ Voix : le PC écrit, les téléphones parlent ═══
function ttsText(e) {
  switch (e.type) {
    case 'score': return `${e.points} point${e.points > 1 ? 's' : ''} ${e.athlete}, ${e.technique}`;
    case 'foul': return `Faute ${e.athlete}, 1 point ${e.opponent}`;
    case 'pin': return `Tombé, victoire ${e.athlete} !`;
    case 'passivity_warning': return `Passivité ${e.athlete}`;
    case 'passivity_point': return `Point de passivité ${e.athlete}`;
    case 'match_end': return e.winner === 'egal' ? 'Fin du match, égalité' : `Fin du match, victoire ${e.winner}`;
    case 'period_end': return `Fin de période, pause de ${cfg.pause} secondes`;
    default: return '';
  }
}
function broadTTS(e) {
  const text = ttsText(e);
  if (!S.sid || !cfg.tts || !text) return;
  DB.ref('sessions/' + S.sid + '/ttsCommand').set({ text, lang: 'fr-FR', timestamp: Date.now() + clockOffset }).catch(() => {});
}
let ttsOff = null, lastTts = 0;
function startTTS(sid) {
  const r = DB.ref('sessions/' + sid + '/ttsCommand');
  const fn = r.on('value', s => {
    const d = s.val(); if (!d || d.timestamp <= lastTts || Date.now() + clockOffset - d.timestamp > 5000) return;
    lastTts = d.timestamp; if (cfg.tts) speak(d.text, d.lang);
  });
  return () => r.off('value', fn);
}
function speak(text, lang = 'fr-FR') {
  if (!window.speechSynthesis) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text); u.lang = lang; u.rate = 1.1;
  const v = speechSynthesis.getVoices().filter(x => x.lang.startsWith('fr'));
  u.voice = v.find(x => x.name.includes('Thomas')) || v[0] || null;
  speechSynthesis.speak(u);
}

// ═══ Paramètres ═══
const drawer = $('drawer');
function openSettings() { drawer.setAttribute('data-open', ''); drawer.inert = false; $('btn-drawer-close').focus(); }
function closeSettings() { drawer.removeAttribute('data-open'); drawer.inert = true; }
$('btn-settings').onclick = openSettings; $('btn-drawer-close').onclick = closeSettings;
document.querySelectorAll('[data-k]').forEach(b => {
  b.setAttribute('aria-checked', String(!!cfg[b.dataset.k]));
  b.onclick = () => { cfg[b.dataset.k] = !cfg[b.dataset.k]; b.setAttribute('aria-checked', String(cfg[b.dataset.k])); saveCfg(); };
});
document.querySelectorAll('[data-n]').forEach(i => {
  if (i.tagName !== 'INPUT') return;
  i.value = cfg[i.dataset.n];
  i.onchange = () => { const v = +i.value; if (v >= +i.min && v <= +i.max) { cfg[i.dataset.n] = v; saveCfg(); } else i.value = cfg[i.dataset.n]; };
});
$('cfg-mats').value = cfg.matSz;
$('cfg-mats').oninput = e => { cfg.matSz = +e.target.value; saveCfg(); cells.forEach(c => { c.ring.style.width = c.ring.style.height = cfg.matSz + '%'; }); };
function setAccent(i) {
  cfg.accent = i; saveCfg(); document.documentElement.style.setProperty('--accent', ACCENTS[i][0]);
  document.querySelectorAll('#swatches button').forEach((b, j) => b.setAttribute('aria-pressed', String(j === i)));
}
ACCENTS.forEach(([, hex], i) => {
  const b = el('button', 'size-6 rounded-full border-2 border-transparent aria-pressed:border-white aria-pressed:scale-110'); b.style.background = hex; b.setAttribute('aria-label', 'Accent ' + (i + 1));
  b.onclick = () => setAccent(i); $('swatches').append(b);
});
$('btn-copy').onclick = () => {
  if (!S.sid) return toast('Aucune session', '', 'err');
  navigator.clipboard.writeText(APP_URL + 'phone.html?session=' + S.sid).then(() => toast('Lien copié', '', 'ok'), () => toast('Copie impossible', '', 'err'));
};
$('btn-csv').onclick = () => {
  if (!S.evts.length) return toast('Rien à exporter', '', 'err');
  const rows = S.evts.map(e => [new Date(e.ts * 1000).toLocaleTimeString('fr-FR'), NAME[e.a], e.pts, e.tech, e.period].join(';'));
  const a = el('a'); a.href = URL.createObjectURL(new Blob(['\ufeffHeure;Athlète;Points;Technique;Période\n' + rows.join('\n')], { type: 'text/csv' })); a.download = 'wrp_' + (S.sid || 'match') + '.csv'; a.click(); URL.revokeObjectURL(a.href);
};
$('btn-end').onclick = () => {
  if (!S.sid || !confirm('Terminer la session ?')) return;
  pauseMatch(); clearTimers();
  DB.ref('sessions/' + S.sid).update({ status: 'finished' }).catch(() => {});
  closeSettings(); toast('Session terminée', '', 'err');
};

// ═══ Barre de points (générée) ═══
(function buildScoreBar() {
  const bar = $('score-bar'), st = { r: ['text-red', 'hover:bg-red/10'], b: ['text-blue', 'hover:bg-blue/10'] };
  const btn = (a, pts, tech) => {
    const b = el('button', `flex flex-col items-center justify-center gap-0.5 border-r border-line py-2 transition-colors duration-fast active:bg-white/10 ${st[a][1]}`);
    b.setAttribute('aria-label', `+${pts} ${NAME[a]}`);
    b.append(el('span', `font-disp text-2xl font-black leading-none ${st[a][0]}`, '+' + pts), el('span', 'text-[9px] text-dim', NAME[a]));
    b.onclick = () => addScore(a, pts, tech);
    return b;
  };
  const mid = el('div', 'order-last col-span-4 flex items-center justify-center gap-1.5 border-t border-line p-2 lg:order-none lg:col-span-1 lg:flex-col lg:border-t-0');
  for (const a of ['r', 'b']) {
    const p = el('button', `min-h-9 flex-1 rounded-sm border px-2 text-[10px] font-extrabold lg:w-full lg:flex-none ${a === 'r' ? 'border-red/30 bg-red/15 text-red hover:bg-red/25' : 'border-blue/30 bg-blue/15 text-blue hover:bg-blue/25'}`, 'Tombé ' + FR[a]);
    p.onclick = () => askPin(a); mid.append(p);
  }
  [[1, 'technique'], [2, 'technique'], [4, 'grande technique'], [5, 'technique']].forEach(([p, t]) => bar.append(btn('r', p, t)));
  bar.append(mid);
  [[5, 'technique'], [4, 'grande technique'], [2, 'technique'], [1, 'technique']].forEach(([p, t]) => bar.append(btn('b', p, t)));
})();

// ═══ Branchements et raccourcis ═══
$('btn-new').onclick = newSession; $('btn-start').onclick = startMatch; $('btn-pause').onclick = pauseMatch; $('btn-reset').onclick = resetMatch;
$('btn-clearlog').onclick = () => $('elog').replaceChildren();
document.querySelectorAll('[data-foul]').forEach(b => { b.onclick = () => applyFoul(b.dataset.foul); });
document.querySelectorAll('[data-passiv]').forEach(b => { b.onclick = () => applyPassiv(b.dataset.passiv); });
document.addEventListener('keydown', e => {
  if (e.target.closest('input,select,textarea,button,dialog') && e.code !== 'Escape') return;
  if (e.ctrlKey || e.metaKey) return;
  if (e.code === 'Space') { e.preventDefault(); S.running ? pauseMatch() : startMatch(); }
  else if (e.code === 'Comma') addScore('r', 1, 'technique');
  else if (e.code === 'Period') addScore('b', 1, 'technique');
  else if (e.code === 'KeyS') openSettings();
  else if (e.code === 'Escape') closeSettings();
});
window.addEventListener('beforeunload', () => saveS());

setAccent(cfg.accent); setMat(cfg.mat); setSkel(cfg.skel); setLayout(4); render(); addEvt('s', 'Système prêt');
