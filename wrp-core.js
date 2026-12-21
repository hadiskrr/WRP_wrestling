'use strict';
/* WRP — noyau commun (PC, téléphone, admin) : page de maintenance, logs, réglages globaux.
   À charger après firebase-init.js et firebase-auth/database. N'ajoute que window.WRP. */
(() => {
  const db = firebase.database(), auth = firebase.auth();
  const DEF = { fps: 30, kbps: 2500, lens: 'auto', pose: true, maxPhones: 4 };
  const W = window.WRP = { settings: { ...DEF }, admin: false, maint: { on: false }, noGate: false, _set: [], _adm: [] };
  W.onSettings = f => { W._set.push(f); f(W.settings); };
  W.onAdmin = f => { W._adm.push(f); f(W.admin); };

  // ── Logs : une ligne par événement utile, jamais de mot de passe ni d'e-mail ──
  W.log = (type, msg, sid) => {
    const u = auth.currentUser; if (!u) return;
    db.ref('logs').push({ t: firebase.database.ServerValue.TIMESTAMP, type, msg: String(msg).slice(0, 280), uid: u.uid, sid: sid || null }).catch(() => {});
  };
  let lastErr = 0;
  const jsErr = m => { if (Date.now() - lastErr > 10000) { lastErr = Date.now(); W.log('error', m); } }; // 1 erreur / 10 s max
  addEventListener('error', e => jsErr((e.message || 'erreur') + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno));
  addEventListener('unhandledrejection', e => jsErr('promesse : ' + (e.reason && e.reason.message || e.reason)));

  // ── Page de maintenance ──
  const el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text != null) e.textContent = text; return e; };
  const gate = el('div', 'fixed inset-0 z-[300] hidden place-items-center overflow-y-auto bg-bg p-6 text-center');
  gate.setAttribute('role', 'status'); gate.setAttribute('aria-live', 'polite');
  const msg = el('p', 'max-w-xs text-sm leading-relaxed text-mute'), until = el('p', 'text-xs font-semibold text-dim');
  const box = el('div', 'flex flex-col items-center gap-4');
  box.append(el('div', 'font-disp text-5xl font-black italic leading-none tracking-tighter', 'WRP'), el('div', 'label', 'Wrestling Referee Pro'), el('div', 'h-[3px] w-12 rounded-full bg-accent'), el('h1', 'text-xl font-bold', 'Maintenance en cours'), msg, until);
  gate.append(box);
  document.documentElement.append(gate); // hors du <body> : body devient inert sans toucher à la page

  const bar = el('div', 'fixed inset-x-0 bottom-0 z-[250] hidden bg-amber px-4 py-1.5 text-center text-xs font-bold text-black');
  bar.textContent = 'Maintenance active : seuls les administrateurs voient le site.';
  document.documentElement.append(bar);

  const render = () => {
    const m = W.maint, on = !!m.on && !W.noGate;
    const block = on && !W.admin;
    gate.classList.toggle('hidden', !block); gate.classList.toggle('grid', block);
    bar.classList.toggle('hidden', !(on && W.admin && !W.noBar));
    document.body.inert = block;
    msg.textContent = m.message || 'Le site est en pause pour quelques améliorations. Il revient bientôt.';
    until.textContent = m.until ? 'Retour prévu : ' + new Date(m.until).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '';
  };
  W.render = render;

  // `config` est lisible sans connexion : la pause s'affiche aussi sur l'écran de login.
  db.ref('config/maintenance').on('value', s => { W.maint = s.val() || { on: false }; render(); }, () => {});
  db.ref('config/settings').on('value', s => { W.settings = { ...DEF, ...(s.val() || {}) }; W._set.forEach(f => f(W.settings)); }, () => {});
  auth.onAuthStateChanged(u => {
    W.admin = false; render();
    if (!u) { W._adm.forEach(f => f(false)); return; }
    db.ref('admins/' + u.uid).once('value').then(s => { W.admin = s.val() === true; }).catch(() => {}).then(() => { render(); W._adm.forEach(f => f(W.admin)); });
  });
  document.addEventListener('DOMContentLoaded', render);
})();
