// WRP — Synthèse vocale multicast (< 200ms)
// Le PC écrit dans RTDB → les 4 téléphones lisent et parlent localement

import { rtdb } from "./firebase-config.js";
import {
  ref, set, onValue, off, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

// ── Construire l'annonce vocale ──
function buildText(event) {
  switch (event.type) {
    case "score":
      return `${event.points} point${event.points > 1 ? "s" : ""} ${event.athlete} — ${event.technique}`;
    case "foul":
      return `STOP — faute ${event.athlete} — ${event.description}`;
    case "pin":
      return `TOMBÉ — victoire ${event.athlete} !`;
    case "passivity_warning":
      return `Avertissement passivité — ${event.athlete}`;
    case "passivity_point":
      return `Point passivité accordé à ${event.athlete}`;
    case "match_end":
      return event.winner === "egal"
        ? "Fin du match — égalité"
        : `Fin du match — victoire ${event.winner}`;
    case "period_end":
      return "Fin de la période";
    default:
      return "";
  }
}

// ── PC → envoie la commande TTS ──
export async function broadcastTTS(sessionId, event) {
  const text = buildText(event);
  if (!text) return;
  await set(ref(rtdb, `sessions/${sessionId}/ttsCommand`), {
    text,
    lang: "fr-FR",
    timestamp: Date.now(),
    serverTime: serverTimestamp()
  });
}

// ── TÉLÉPHONE → écoute et parle ──
let lastTTSTimestamp = 0;

export function startTTSListener(sessionId) {
  const ttsRef = ref(rtdb, `sessions/${sessionId}/ttsCommand`);
  onValue(ttsRef, (snap) => {
    if (!snap.exists()) return;
    const { text, lang, timestamp } = snap.val();
    if (timestamp <= lastTTSTimestamp) return;
    if (Date.now() - timestamp > 5000) return; // ignore si trop vieux
    lastTTSTimestamp = timestamp;
    speak(text, lang);
  });
  return () => off(ttsRef, "value");
}

// ── Parle avec Web Speech API ──
function speak(text, lang = "fr-FR") {
  if (!window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang  = lang;
  u.rate  = 1.15;
  u.pitch = 1.0;
  const voices = window.speechSynthesis.getVoices();
  const best = voices.find(v => v.lang.startsWith("fr") && v.name.includes("Thomas"))
            ?? voices.find(v => v.lang.startsWith("fr"));
  if (best) u.voice = best;
  window.speechSynthesis.speak(u);
}
