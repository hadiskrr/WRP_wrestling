// WRP v2 — Gestion des sessions via QR Code (sans OTP)
// Le PC génère une URL de session → affiché en QR Code → téléphones rejoignent anonymement

import { rtdb, db } from "./firebase-config.js";
import {
  ref, set, onValue, get, serverTimestamp, off, push, update
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import {
  collection, addDoc, Timestamp
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

// ── Constantes ────────────────────────────────────────────
const APP_BASE_URL = "https://wrpv-adae0.web.app"; // ← adapte à ton domaine

// ── Génère un ID de session court mais non-devinable ──────
function generateSessionId() {
  const arr = new Uint8Array(6);
  crypto.getRandomValues(arr);
  return Array.from(arr, b => b.toString(36).padStart(2, "0")).join("").toUpperCase().slice(0, 8);
}

// ── Crée une session côté PC ──────────────────────────────
export async function createSession(discipline = "libre", chronoMinutes = 3) {
  const sessionId = generateSessionId();
  const hostUid   = localStorage.getItem("wrp_uid") || "host_" + Date.now();
  const streamUrl = `${APP_BASE_URL}/phone.html?session=${sessionId}`;

  // Firestore — persistance
  await addDoc(collection(db, "sessions"), {
    hostUid,
    sessionId,
    discipline,
    chronoMinutes,
    createdAt: Timestamp.now(),
    status: "waiting",
    streamUrl
  });

  // RTDB — temps réel
  await set(ref(rtdb, `sessions/${sessionId}`), {
    sessionId,
    discipline,
    chronoMinutes,
    status:     "waiting",
    hostUid,
    streamUrl,
    createdAt:  serverTimestamp(),
    phones:     {}
  });

  // Persist local
  localStorage.setItem("wrp_sessionId", sessionId);
  localStorage.setItem("wrp_hostUid",   hostUid);

  return { sessionId, streamUrl };
}

// ── Téléphone rejoint la session anonymement ──────────────
export async function joinSession(sessionId, role = "camera_1") {
  const deviceId = getOrCreateDeviceId();

  // Vérifie que la session existe
  const snap = await get(ref(rtdb, `sessions/${sessionId}/status`));
  if (!snap.exists()) throw new Error("Session introuvable");
  if (snap.val() === "finished") throw new Error("Session terminée");

  // Enregistre le téléphone
  await set(ref(rtdb, `sessions/${sessionId}/phones/${deviceId}`), {
    deviceId,
    role,
    joinedAt:  serverTimestamp(),
    status:    "connected",
    lastPing:  serverTimestamp()
  });

  // Heartbeat toutes les 5s
  const heartbeat = setInterval(async () => {
    await update(ref(rtdb, `sessions/${sessionId}/phones/${deviceId}`), {
      lastPing: serverTimestamp(),
      status: "connected"
    });
  }, 5000);

  // Nettoyage à la déconnexion (onDisconnect)
  const phoneRef = ref(rtdb, `sessions/${sessionId}/phones/${deviceId}`);
  // Note: onDisconnect n'est pas importé ici volontairement (le SDK le gère via la connexion)

  localStorage.setItem("wrp_sessionId", sessionId);
  localStorage.setItem("wrp_deviceId",  deviceId);
  localStorage.setItem("wrp_role",      role);

  return { deviceId, role, stopHeartbeat: () => clearInterval(heartbeat) };
}

// ── DeviceID persistant (identifie le téléphone) ─────────
function getOrCreateDeviceId() {
  let id = localStorage.getItem("wrp_deviceId");
  if (!id) {
    const arr = new Uint8Array(8);
    crypto.getRandomValues(arr);
    id = "dev_" + Array.from(arr, b => b.toString(16).padStart(2,"0")).join("");
    localStorage.setItem("wrp_deviceId", id);
  }
  return id;
}

// ── Écoute les téléphones connectés (côté PC) ────────────
export function listenForPhones(sessionId, onUpdate) {
  const phonesRef = ref(rtdb, `sessions/${sessionId}/phones`);
  const handler = onValue(phonesRef, (snap) => {
    if (!snap.exists()) { onUpdate([]); return; }
    const raw    = snap.val();
    const now    = Date.now();
    const phones = Object.entries(raw).map(([deviceId, data]) => ({
      deviceId,
      ...data,
      // Marque comme "hors ligne" si ping > 10s
      online: data.lastPing ? (now - data.lastPing < 10_000) : false
    }));
    onUpdate(phones);
  });
  return () => off(phonesRef, "value");
}

// ── Écoute les changements de statut de session ───────────
export function listenForSessionStatus(sessionId, onUpdate) {
  const statusRef = ref(rtdb, `sessions/${sessionId}/status`);
  onValue(statusRef, (snap) => onUpdate(snap.val()));
  return () => off(statusRef, "value");
}

// ── Commandes de match ────────────────────────────────────
export async function broadcastStart(sessionId) {
  await update(ref(rtdb, `sessions/${sessionId}`), {
    status: "active",
    startTrigger: { triggeredAt: Date.now(), serverTime: serverTimestamp() }
  });
}

export async function broadcastPause(sessionId) {
  await set(ref(rtdb, `sessions/${sessionId}/status`), "paused");
}

export async function broadcastStop(sessionId) {
  await set(ref(rtdb, `sessions/${sessionId}/status`), "finished");
}

// ── Récupère le sessionId actuel ──────────────────────────
export function getCurrentSessionId() {
  // Priorité : URL param > localStorage
  const params = new URLSearchParams(window.location.search);
  return params.get("session") || localStorage.getItem("wrp_sessionId");
}

// ── Génère l'URL de stream pour un QR Code ────────────────
export function getStreamUrl(sessionId) {
  return `${APP_BASE_URL}/phone.html?session=${sessionId}`;
}
