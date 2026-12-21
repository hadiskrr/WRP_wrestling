'use strict';
/* WRP — session administrateur : maintenance, réglages globaux, sessions, logs.
   Réservé aux comptes présents dans /admins (écriture manuelle dans la console Firebase). */

const DB = firebase.database(), FA = firebase.auth();
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const TS = firebase.database.ServerValue.TIMESTAMP;
WRP.noGate = true; WRP.noBar = true; // la page admin n'est jamais bloquée par la maintenance

const VIEWS = ['v-login', 'v-denied', 'v-admin'];
const show = id => { VIEWS.forEach(v => $(v).classList.toggle('!hidden', v !== id)); $('btn-out').classList.toggle('!hidden', id === 'v-login'); $('boot')?.remove(); };

// ── Connexion ──
const AUTH_MSG = { 'auth/invalid-credential': 'E-mail ou mot de passe incorrect.', 'auth/too-many-requests': 'Trop d\'essais. Réessayez plus tard.', 'auth/unauthorized-domain': 'Domaine non autorisé dans Firebase.' };
const authErr = e => { $('a-err').textContent = AUTH_MSG[e.code] || e.message; };
$('f-login').onsubmit = e => { e.preventDefault(); FA.signInWithEmailAndPassword($('a-em').value.trim(), $('a-pw').value).catch(authErr); };
$('btn-google').onclick = () => FA.signInWithPopup(new firebase.auth.GoogleAuthProvider()).catch(authErr);
$('btn-out').onclick = () => FA.signOut();
$('btn-copy').onclick = () => navigator.clipboard && navigator.clipboard.writeText($('uid').textContent).then(() => { $('btn-copy').textContent = 'Copié'; });

// Le noyau résout le statut admin après chaque changement de connexion.
let booted = false;
WRP._adm.push(adm => {
  const u = FA.currentUser;
  if (!u) { show('v-login'); return; }
  if (!adm) { $('uid').textContent = u.uid; show('v-denied'); return; }
  show('v-admin');
  if (!booted) { booted = true; boot(); }
});
FA.onAuthStateChanged(u => { if (!u) show('v-login'); });

// ── Maintenance ──
let maint = { on: false };
const toLocalInput = ms => { const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
function renderMaint() {
  const on = !!maint.on, st = $('m-state');
  st.textContent = on ? 'Site en pause' : 'Site ouvert';
  st.className = 'ml-auto rounded-full border px-3 py-1 text-[11px] font-bold ' + (on ? 'border-amber/40 bg-amber/15 text-amber' : 'border-green/30 bg-green/10 text-green');
  $('btn-maint').textContent = on ? 'Rouvrir le site' : 'Mettre le site en pause';
  if (document.activeElement !== $('m-msg')) $('m-msg').value = maint.message || '';
  if (document.activeElement !== $('m-until')) $('m-until').value = maint.until ? toLocalInput(maint.until) : '';
}
function saveMaint(on) {
  const until = $('m-until').value ? new Date($('m-until').value).getTime() : null;
  const v = { on, message: $('m-msg').value.trim().slice(0, 200), by: FA.currentUser.uid, at: TS };
  if (until) v.until = until;
  return DB.ref('config/maintenance').set(v).then(() => WRP.log('admin', 'maintenance ' + (on ? 'activée' : 'désactivée')));
}
$('btn-maint').onclick = () => {
  const on = !maint.on;
  if (on && !confirm('Couper le site pour tout le monde sauf les administrateurs ?')) return;
  saveMaint(on).catch(e => alert('Échec : ' + e.message));
};
$('btn-maint-save').onclick = () => saveMaint(!!maint.on).catch(e => alert('Échec : ' + e.message));

// ── Réglages ──
function renderSet(s) {
  $('s-fps').value = s.fps; $('s-kbps').value = s.kbps; $('s-lens').value = s.lens; $('s-max').value = s.maxPhones; $('s-pose').checked = !!s.pose;
}
$('btn-set').onclick = () => {
  const n = (id, lo, hi) => Math.min(hi, Math.max(lo, Math.round(+$(id).value) || lo));
  const v = { fps: $('s-fps').value === '60' ? 60 : 30, kbps: n('s-kbps', 500, 8000), lens: ['auto', 'wide', 'main'].includes($('s-lens').value) ? $('s-lens').value : 'auto', maxPhones: n('s-max', 1, 8), pose: $('s-pose').checked };
  DB.ref('config/settings').set(v).then(() => { WRP.log('admin', 'réglages : ' + JSON.stringify(v)); $('btn-set').textContent = 'Appliqué'; setTimeout(() => { $('btn-set').textContent = 'Appliquer'; }, 1500); }).catch(e => alert('Échec : ' + e.message));
};

// ── Sessions : relevé toutes les 8 s (un écouteur direct rechargerait les poses à 10/s) ──
let sessTimer = null;
const ago = t => { const s = Math.max(0, (Date.now() - t) / 1000); return s < 90 ? Math.round(s) + ' s' : s < 5400 ? Math.round(s / 60) + ' min' : Math.round(s / 3600) + ' h'; };
async function loadSessions() {
  const list = $('sess-list');
  try {
    const snap = await DB.ref('sessions').orderByChild('createdAt').limitToLast(15).once('value');
    const rows = []; snap.forEach(c => { rows.push({ id: c.key, ...c.val() }); });
    rows.reverse();
    list.replaceChildren(...(rows.length ? rows.map(sessRow) : [el('p', 'text-sm text-dim', 'Aucune session.')]));
    $('btn-close-all').disabled = !rows.some(r => r.status !== 'finished');
    list._rows = rows;
  } catch (e) { list.replaceChildren(el('p', 'text-sm text-red', 'Lecture impossible : ' + e.message)); }
}
function sessRow(r) {
  const phones = Object.values(r.phones || {}).filter(p => p.status === 'connected' && Date.now() - (p.lastPing || 0) < 20000).length;
  const row = el('div', 'flex flex-wrap items-center gap-3 rounded-md border border-line bg-raised px-3 py-2 text-sm');
  const open = r.status !== 'finished';
  row.append(el('b', 'font-mono tracking-widest', r.id), el('span', 'rounded-full border border-line px-2 py-0.5 text-[11px] font-bold ' + (open ? 'text-green' : 'text-dim'), r.status || '?'),
    el('span', 'text-mute', phones + ' téléphone' + (phones > 1 ? 's' : '')), el('span', 'text-dim', r.createdAt ? 'il y a ' + ago(r.createdAt) : ''));
  const b = el('button', 'btn btn-ghost ml-auto min-h-[44px]', 'Fermer'); b.disabled = !open;
  b.onclick = () => closeSession(r.id);
  row.append(b);
  return row;
}
const closeSession = id => DB.ref('sessions/' + id).update({ status: 'finished', closedBy: 'admin' }).then(() => { WRP.log('admin', 'session fermée', id); loadSessions(); }).catch(e => alert('Échec : ' + e.message));
$('btn-refresh').onclick = loadSessions;
$('btn-close-all').onclick = () => {
  const open = ($('sess-list')._rows || []).filter(r => r.status !== 'finished');
  if (open.length && confirm('Fermer ' + open.length + ' session(s) ?')) Promise.all(open.map(r => closeSession(r.id)));
};

// ── Logs ──
const LOGS = [];
const TYPE_COLOR = { error: 'text-red', warn: 'text-amber', admin: 'text-accent', auth: 'text-blue', match: 'text-green' };
const fmt = t => new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'medium' });
function renderLogs() {
  const ty = $('log-type').value, q = $('log-q').value.trim().toLowerCase();
  const rows = LOGS.filter(l => (!ty || l.type === ty) && (!q || (l.msg + ' ' + (l.sid || '') + ' ' + l.uid).toLowerCase().includes(q)));
  $('log-n').textContent = rows.length + ' / ' + LOGS.length;
  $('log-list').replaceChildren(...rows.slice(0, 200).map(l => {
    const li = el('li', 'flex flex-wrap gap-x-3 border-b border-line px-3 py-1.5 last:border-0');
    li.append(el('span', 'text-dim', fmt(l.t)), el('b', 'w-12 ' + (TYPE_COLOR[l.type] || 'text-mute'), l.type), el('span', 'min-w-0 flex-1 break-words text-ink', l.msg), el('span', 'text-dim', (l.sid || '') + ' ' + String(l.uid).slice(0, 6)));
    return li;
  }));
}
['input', 'change'].forEach(ev => { $('log-type').addEventListener(ev, renderLogs); $('log-q').addEventListener(ev, renderLogs); });
$('btn-csv').onclick = () => {
  const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"';
  const csv = '\ufeffdate;type;message;session;uid\n' + LOGS.map(l => [fmt(l.t), l.type, l.msg, l.sid || '', l.uid].map(q).join(';')).join('\n');
  const a = el('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = 'wrp-logs.csv'; a.click(); URL.revokeObjectURL(a.href);
};
$('btn-clear').onclick = () => {
  if (!confirm('Supprimer tous les logs ? Action définitive.')) return;
  DB.ref('logs').remove().then(() => { LOGS.length = 0; renderLogs(); WRP.log('admin', 'logs vidés'); }).catch(e => alert('Échec : ' + e.message));
};

function boot() {
  DB.ref('config/maintenance').on('value', s => { maint = s.val() || { on: false }; renderMaint(); });
  WRP.onSettings(renderSet);
  loadSessions(); sessTimer = setInterval(() => { if (!document.hidden) loadSessions(); }, 8000);
  const lr = DB.ref('logs').limitToLast(200);
  lr.on('child_added', s => { LOGS.unshift({ id: s.key, ...s.val() }); if (LOGS.length > 400) LOGS.pop(); renderLogs(); });
  lr.on('child_removed', s => { const i = LOGS.findIndex(l => l.id === s.key); if (i >= 0) { LOGS.splice(i, 1); renderLogs(); } });
  WRP.log('auth', 'admin connecté');
}
