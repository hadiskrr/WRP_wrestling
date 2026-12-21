'use strict';
/* WRP — page caméra (téléphone)
   Filme, envoie la vidéo au PC (WebRTC), détecte le squelette (MediaPipe) et lit les annonces. */

const DB = firebase.database();
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

// L'identifiant de session vient de l'URL : on le valide avant de l'afficher ou de l'utiliser.
const SID = (new URLSearchParams(location.search).get('session') || '').toUpperCase();
const SID_OK = /^[A-Z0-9]{4,16}$/.test(SID);
const DEVID = (() => {
  let id = localStorage.getItem('wrp_dev');
  if (!id) { id = 'd_' + Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem('wrp_dev', id); }
  return id;
})();
const ROLES = [['camera_1', 'Caméra 1 — Face'], ['camera_2', 'Caméra 2 — Côté'], ['camera_3', 'Caméra 3 — Dessus'], ['camera_4', 'Caméra 4 — Arrière']];
const base = () => 'sessions/' + SID;

let role = 'camera_1', stream = null, pc = null, hb = null, pose = null, wake = null;
let clockOffset = 0;
DB.ref('.info/serverTimeOffset').on('value', s => { clockOffset = s.val() || 0; });

// ── Écran d'accueil ──
const card = $('card');
const logo = () => el('div', 'font-disp text-3xl font-black italic tracking-tight', 'WRP');
function showMsg(msg, err) { card.replaceChildren(logo(), el('p', 'text-center text-sm ' + (err ? 'font-bold text-red' : 'text-mute'), msg)); }
function showForm() {
  const sel = el('select', 'field appearance-none');
  ROLES.forEach(([v, t]) => sel.append(new Option(t, v)));
  const err = el('p', 'min-h-4 text-center text-xs text-red'); err.setAttribute('role', 'alert');
  const btn = el('button', 'btn btn-main w-full', 'Rejoindre');
  btn.onclick = async () => {
    role = sel.value; btn.disabled = true; btn.textContent = 'Vérification…'; err.textContent = '';
    try {
      const s = await DB.ref(base() + '/status').once('value');
      if (!s.exists()) throw new Error('Session introuvable. Scannez un nouveau QR code.');
      if (s.val() === 'finished') throw new Error('Cette session est terminée.');
      const ph = await DB.ref(base() + '/phones').once('value'); let n = 0;
      ph.forEach(c => { if (c.key !== DEVID && c.val().status === 'connected') n++; });
      if (n >= WRP.settings.maxPhones) throw new Error('Session complète : ' + WRP.settings.maxPhones + ' téléphones maximum.');
      await start(role);
    } catch (e) { err.textContent = e.message || 'Erreur.'; btn.disabled = false; btn.textContent = 'Réessayer'; }
  };
  card.replaceChildren(logo(), el('p', 'text-center text-sm text-mute', 'Flux vidéo anonyme. Aucun compte requis.'),
    el('div', 'rounded-md border border-accent/25 bg-accent/10 px-5 py-2.5 font-mono text-xl font-bold tracking-[.25em] text-accent', SID), sel, err, btn);
}

(async function init() {
  if (!SID_OK) return showMsg("Aucune session valide dans l'adresse. Scannez le QR code du tableau de bord.", true);
  try { await firebase.auth().signInAnonymously(); } catch (_) { /* shortcut: sans connexion anonyme, les règles de la base doivent rester ouvertes aux téléphones */ }
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem('wrp_phone_' + SID) || 'null'); } catch (_) { /* ignoré */ }
  if (!saved || !saved.role) return showForm();
  showMsg('Reconnexion…');
  try {
    const s = await DB.ref(base() + '/status').once('value');
    if (s.exists() && s.val() !== 'finished') { role = saved.role; await start(role); } else showForm();
  } catch (_) { showForm(); }
})();

// ── Déroulé ──
async function start(r) {
  setPill('', 'Caméra…');
  stream = await openCamera();
  const vid = $('vid'); vid.srcObject = stream; await vid.play().catch(() => {});
  $('ov').style.display = 'none'; $('hud').style.display = 'flex';
  $('role-chip').textContent = r.replace('camera_', 'Cam '); $('sid-chip').textContent = SID;
  setPill('live', 'Caméra active'); camInfo(); measureFps();
  $('lens-btn').onclick = () => nextLens().catch(e => console.warn('[CAM]', e));
  WRP.log('info', 'téléphone ' + r + ' connecté', SID);
  await register(r);
  localStorage.setItem('wrp_phone_' + SID, JSON.stringify({ role: r }));
  keepAwake();
  DB.ref(base() + '/config').on('value', s => { if (s.val() && s.val().showSkeletons === false) clearSkel(); });
  DB.ref(base() + '/status').on('value', s => statusPill(s.val()));
  listenTTS();
  setPill('live', 'Connexion vidéo…');
  await startRTC(r);
  if (WRP.settings.pose) initPose();
}

// Objectif : le plus grand angle possible. Les navigateurs n'exposent pas l'angle de vue : on lit le nom de l'objectif
// (« Back Ultra Wide Camera » sur iPhone), puis on règle le zoom au minimum. shortcut: Android sans nom parlant, bouton « Objectif ».
const ULTRA = /ultra|0[.,]5|grand.?angle/i, FRONT = /front|user|avant|facetime|selfie/i;
const camOpts = id => ({ audio: false, video: { ...(id ? { deviceId: { exact: id } } : { facingMode: { ideal: 'environment' } }), width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: WRP.settings.fps } } });
const gum = c => navigator.mediaDevices.getUserMedia(c);
const backCams = async () => (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput' && !FRONT.test(d.label));
async function widest(s) { // zoom minimal : 0,5× quand l'objectif le permet
  const t = s.getVideoTracks()[0], z = t.getCapabilities && t.getCapabilities().zoom;
  if (z) await t.applyConstraints({ advanced: [{ zoom: z.min }] }).catch(() => {});
}
async function openCamera() {
  let s = null;
  for (const c of [camOpts(), { video: true, audio: false }]) {
    try { s = await gum(c); break; } catch (e) { console.warn('[CAM]', e.name); WRP.log('warn', 'caméra : ' + e.name, SID); }
  }
  if (!s) throw new Error('Accès à la caméra refusé. Vérifiez les autorisations du navigateur.');
  if (WRP.settings.lens !== 'main') {
    const want = localStorage.getItem('wrp_lens'), cams = await backCams();
    const pick = cams.find(d => d.deviceId === want) || cams.find(d => ULTRA.test(d.label));
    if (pick && pick.deviceId !== s.getVideoTracks()[0].getSettings().deviceId) {
      s.getTracks().forEach(t => t.stop()); // Android n'ouvre pas deux objectifs à la fois
      s = await gum(camOpts(pick.deviceId)).catch(() => gum(camOpts()));
    }
  }
  if (WRP.settings.lens !== 'main') await widest(s);
  return s;
}
async function nextLens() {
  const cams = await backCams(); if (cams.length < 2) return setPill('', 'Un seul objectif');
  const cur = stream.getVideoTracks()[0].getSettings().deviceId, nxt = cams[(cams.findIndex(d => d.deviceId === cur) + 1) % cams.length];
  stream.getTracks().forEach(t => t.stop());
  const s = await gum(camOpts(nxt.deviceId)).catch(() => null) || await gum(camOpts(cur)).catch(() => null);
  if (!s) return setPill('err', 'Objectif indisponible');
  await widest(s);
  localStorage.setItem('wrp_lens', nxt.deviceId);
  const t = s.getVideoTracks()[0]; t.contentHint = 'motion';
  const snd = pc && pc.getSenders().find(x => x.track && x.track.kind === 'video');
  if (snd) await snd.replaceTrack(t).catch(() => {}); // pas de nouvelle négociation : le flux ne coupe pas
  stream = s; const v = $('vid'); v.srcObject = s; v.play().catch(() => {});
  camInfo(); setPill('live', 'Objectif changé'); WRP.log('info', 'objectif : ' + (nxt.label || 'sans nom'), SID);
}
function camInfo() { const st = stream.getVideoTracks()[0].getSettings(); $('cam-res').textContent = st.width + '×' + st.height; }
function measureFps() { // images réellement affichées, pas l'objectif demandé
  const v = $('vid'); if (!v.requestVideoFrameCallback) return;
  let n = 0, t0 = performance.now();
  const f = () => { n++; const t = performance.now(); if (t - t0 >= 1000) { $('cam-fps').textContent = Math.round(n * 1000 / (t - t0)); n = 0; t0 = t; } v.requestVideoFrameCallback(f); };
  v.requestVideoFrameCallback(f);
}

// Garde l'écran allumé : un téléphone qui se met en veille coupe le flux
async function keepAwake() {
  if (!('wakeLock' in navigator)) return;
  const lock = async () => { try { wake = await navigator.wakeLock.request('screen'); } catch (_) { /* refusé : batterie faible */ } };
  await lock();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') lock(); });
}

async function register(r) {
  const ref = DB.ref(base() + '/phones/' + DEVID);
  await ref.set({ deviceId: DEVID, role: r, joinedAt: firebase.database.ServerValue.TIMESTAMP, lastPing: firebase.database.ServerValue.TIMESTAMP, status: 'connected' });
  ref.onDisconnect().update({ status: 'offline' });
  clearInterval(hb);
  hb = setInterval(() => ref.update({ lastPing: firebase.database.ServerValue.TIMESTAMP, status: 'connected' }).catch(() => {}), 5000);
}

// ── Squelette ──
const CONN = [[0, 1], [1, 2], [2, 3], [3, 7], [0, 4], [4, 5], [5, 6], [6, 8], [9, 10], [11, 12], [11, 13], [13, 15], [15, 17], [15, 19], [17, 19], [12, 14], [14, 16], [16, 18], [16, 20], [18, 20], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [27, 29], [29, 31], [27, 31], [24, 26], [26, 28], [28, 30], [30, 32], [28, 32]];
const cvs = $('skel'), ctx = cvs.getContext('2d');
function fitCanvas() { cvs.width = innerWidth; cvs.height = innerHeight; }
addEventListener('resize', fitCanvas); fitCanvas();
const clearSkel = () => ctx.clearRect(0, 0, cvs.width, cvs.height);

function initPose() {
  const vid = $('vid');
  if (typeof Pose === 'undefined') { console.warn('[IA] MediaPipe indisponible, flux vidéo seul'); return; }
  pose = new Pose({ locateFile: f => 'https://cdn.jsdelivr.net/npm/@mediapipe/pose/' + f });
  pose.setOptions({ modelComplexity: 0, smoothLandmarks: true, enableSegmentation: false, minDetectionConfidence: .55, minTrackingConfidence: .5 });
  pose.onResults(onPose);
  // Boucle propre : camera_utils rouvrirait une 2e fois la caméra et couperait le flux envoyé au PC.
  let busy = false, last = 0;
  const loop = async now => {
    if (pose && !busy && vid.readyState >= 2 && now - last > 66) { // ~15 images/s pour ménager la batterie
      busy = true; last = now;
      try { await pose.send({ image: vid }); } catch (e) { console.warn('[IA]', e); }
      busy = false;
    }
    if (pose) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

let frames = 0, fpsT = Date.now(), lastSend = 0;
function onPose(res) {
  const lms = res.poseLandmarks || [];
  clearSkel();
  if (lms.length) { drawSkel(lms); frames++; }
  if (Date.now() - fpsT >= 1000) {
    $('ai-fps').textContent = frames; $('ai-pts').textContent = lms.filter(l => l.visibility > .4).length;
    $('ai').style.display = 'block'; frames = 0; fpsT = Date.now();
  }
  const now = Date.now();
  if (now - lastSend < 100) return; // 10 envois/s au maximum
  lastSend = now;
  DB.ref(base() + '/poses/' + role).set({
    landmarks: lms.map(l => ({ x: +l.x.toFixed(4), y: +l.y.toFixed(4), z: +l.z.toFixed(4), v: +(l.visibility || 0).toFixed(3) })),
    ts: now, deviceId: DEVID
  }).catch(() => {});
}
function drawSkel(lms) {
  const v = $('vid'), W = cvs.width, H = cvs.height;
  if (!v.videoWidth) return;
  // object-cover rogne la vidéo : on applique la même échelle aux points
  const s = Math.max(W / v.videoWidth, H / v.videoHeight), ox = (W - v.videoWidth * s) / 2, oy = (H - v.videoHeight * s) / 2;
  const X = l => l.x * v.videoWidth * s + ox, Y = l => l.y * v.videoHeight * s + oy;
  ctx.save(); ctx.lineWidth = Math.max(2, W / 180); ctx.lineCap = ctx.lineJoin = 'round'; ctx.strokeStyle = '#a78bfa'; ctx.globalAlpha = .85;
  ctx.beginPath();
  for (const [a, b] of CONN) { const A = lms[a], B = lms[b]; if (!A || !B || A.visibility < .4 || B.visibility < .4) continue; ctx.moveTo(X(A), Y(A)); ctx.lineTo(X(B), Y(B)); }
  ctx.stroke(); ctx.globalAlpha = 1; ctx.fillStyle = '#fff';
  for (const l of lms) { if (l.visibility < .4) continue; ctx.beginPath(); ctx.arc(X(l), Y(l), Math.max(2, W / 200), 0, 6.2832); ctx.fill(); }
  ctx.restore();
}

// ── WebRTC : le téléphone propose, le PC répond ──
const ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] };
let sigOff = [], retry = null;
// La fluidité passe avant la netteté : si le réseau faiblit, la résolution baisse, pas la cadence.
async function tune() {
  const snd = pc && pc.getSenders().find(x => x.track && x.track.kind === 'video'); if (!snd) return;
  const p = snd.getParameters(); if (!p.encodings || !p.encodings.length) p.encodings = [{}];
  Object.assign(p.encodings[0], { maxFramerate: WRP.settings.fps, maxBitrate: WRP.settings.kbps * 1000 });
  p.degradationPreference = 'maintain-framerate';
  await snd.setParameters(p).catch(e => console.warn('[RTC] réglage', e.name));
}
// Réglages de l'admin appliqués en direct
WRP.onSettings(s => {
  if (!stream) return;
  stream.getVideoTracks()[0].applyConstraints({ frameRate: { ideal: s.fps } }).catch(() => {});
  tune();
  if (!s.pose) { pose = null; clearSkel(); } else if (!pose) initPose();
});
async function startRTC(r) {
  if (!stream) return;
  sigOff.forEach(f => f()); sigOff = [];
  if (pc) { try { pc.close(); } catch (_) { /* déjà fermé */ } }
  const sig = DB.ref(base() + '/webrtc/' + DEVID), q = [];
  await sig.remove().catch(() => {});
  pc = new RTCPeerConnection(ICE);
  stream.getTracks().forEach(t => { if (t.kind === 'video') t.contentHint = 'motion'; pc.addTrack(t, stream); });
  pc.onicecandidate = e => { if (e.candidate) sig.child('phone_ice').push(JSON.stringify(e.candidate.toJSON())).catch(() => {}); };
  const again = ms => { clearTimeout(retry); retry = setTimeout(() => startRTC(r), ms); };
  pc.oniceconnectionstatechange = () => {
    const s = pc.iceConnectionState;
    if (s === 'connected' || s === 'completed') setPill('live', 'Flux envoyé');
    if (s === 'failed') again(3000);
  };
  pc.onconnectionstatechange = () => { if (pc.connectionState === 'disconnected') again(4000); };
  await pc.setLocalDescription(await pc.createOffer());
  tune();
  await sig.set({ role: r, offeredAt: Date.now(), offer: JSON.stringify({ type: pc.localDescription.type, sdp: pc.localDescription.sdp }) });

  const ansRef = sig.child('answer'), iceRef = sig.child('pc_ice');
  let got = false;
  const a = ansRef.on('value', async s => {
    if (!s.exists() || got) return; got = true;
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(JSON.parse(s.val())));
      for (const c of q) await pc.addIceCandidate(c).catch(() => {});
      q.length = 0;
    } catch (e) { console.warn('[RTC] réponse', e); }
  });
  const i = iceRef.on('child_added', async s => {
    if (!s.val()) return;
    const c = new RTCIceCandidate(JSON.parse(s.val()));
    if (pc.remoteDescription) await pc.addIceCandidate(c).catch(() => {}); else q.push(c);
  });
  sigOff = [() => ansRef.off('value', a), () => iceRef.off('child_added', i)];
}

// ── Voix ──
let lastTts = 0;
function listenTTS() {
  DB.ref(base() + '/ttsCommand').on('value', s => {
    const d = s.val(); if (!d || d.timestamp <= lastTts || Date.now() + clockOffset - d.timestamp > 5000) return;
    lastTts = d.timestamp; speak(d.text, d.lang || 'fr-FR');
  });
}
function speak(text, lang) {
  if (!window.speechSynthesis) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text); u.lang = lang; u.rate = 1.1;
  const v = speechSynthesis.getVoices().filter(x => x.lang.startsWith('fr'));
  u.voice = v.find(x => x.name.includes('Thomas')) || v[0] || null;
  speechSynthesis.speak(u);
}

// ── Statut ──
function setPill(state, text) { $('pill').dataset.s = state; $('pill-t').textContent = text; }
function statusPill(s) {
  const t = { waiting: ['', 'En attente'], active: ['live', 'En direct'], paused: ['', 'Pause'], finished: ['err', 'Terminée'] }[s];
  if (t) setPill(t[0], t[1]);
}

addEventListener('beforeunload', () => {
  if (stream) stream.getTracks().forEach(t => t.stop());
  if (pc) try { pc.close(); } catch (_) { /* déjà fermé */ }
  clearInterval(hb); pose = null;
  if (wake) wake.release().catch(() => {});
});
