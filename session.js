// WRP — Gestion des sessions et OTP
import { rtdb, db } from "./firebase-config.js";
import {
  ref, set, onValue, get, serverTimestamp, off
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import {
  collection, addDoc, Timestamp
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

// Génère un code OTP à 6 chiffres
function generateOTP() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(arr[0] % 1_000_000).padStart(6, "0");
}

// Crée une session dans Firebase
export async function createSession(discipline = "libre", chronoMinutes = 3) {
  const otpCode = generateOTP();
  const hostUid = "coach_" + Date.now(); // simplifié sans Auth pour Phase 1

  // Sauvegarde dans Firestore
  const docRef = await addDoc(collection(db, "sessions"), {
    hostUid,
    otpCode,
    discipline,
    chronoMinutes,
    createdAt: Timestamp.now(),
    status: "waiting"
  });
  const sessionId = docRef.id;

  // Sauvegarde dans Realtime Database (sync temps réel)
  await set(ref(rtdb, `sessions/${sessionId}`), {
    otpCode,
    discipline,
    status: "waiting",
    hostUid,
    createdAt: serverTimestamp(),
    phones: {}
  });

  // Stocke localement pour cette session
  localStorage.setItem("wrp_sessionId", sessionId);
  localStorage.setItem("wrp_hostUid", hostUid);

  return { sessionId, otpCode };
}

// Écoute les téléphones qui se connectent
export function listenForPhones(sessionId, onUpdate) {
  const phonesRef = ref(rtdb, `sessions/${sessionId}/phones`);
  onValue(phonesRef, (snap) => {
    if (!snap.exists()) { onUpdate([]); return; }
    const raw = snap.val();
    const phones = Object.entries(raw).map(([deviceId, data]) => ({
      deviceId, ...data
    }));
    onUpdate(phones);
  });
  return () => off(phonesRef, "value");
}

// Démarre le match sur tous les téléphones
export async function broadcastStart(sessionId) {
  await set(ref(rtdb, `sessions/${sessionId}/startTrigger`), {
    triggeredAt: Date.now(),
    serverTime: serverTimestamp()
  });
  await set(ref(rtdb, `sessions/${sessionId}/status`), "active");
}

// Pause
export async function broadcastPause(sessionId) {
  await set(ref(rtdb, `sessions/${sessionId}/status`), "paused");
}

// Arrêt total
export async function broadcastStop(sessionId) {
  await set(ref(rtdb, `sessions/${sessionId}/status`), "finished");
}

// Récupère le sessionId actuel
export function getCurrentSessionId() {
  return localStorage.getItem("wrp_sessionId");
}
