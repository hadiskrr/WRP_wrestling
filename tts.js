// WRP v2 — Synthèse vocale multicast (< 200ms de latence)
// PC écrit → RTDB → téléphones lisent et parlent localement (Web Speech API)

import { rtdb } from "./firebase-config.js";
import {
  ref, set, onValue, off, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

// ── Construction du texte à annoncer ─────────────────────
function buildText(event) {
  switch (event.type) {
    case "score":
      return `${event.points} point${event.points > 1 ? "s" : ""} ${event.athlete} — ${event.technique.replace(/_/g, " ")}`;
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
      return "Fin de la première période — pause de 30 secondes";
    default:
      return "";
  }
}

// ── PC → envoie la commande TTS dans RTDB ────────────────
export async function broadcastTTS(sessionId, event) {
  const text = buildText(event);
  if (!text) return;

  // Écriture atomique — latence réseau ~50-150ms
  await set(ref(rtdb, `sessions/${sessionId}/ttsCommand`), {
    text,
    lang:       "fr-FR",
    timestamp:  Date.now(),
    serverTime: serverTimestamp()
  });
}

// ── TÉLÉPHONE → écoute et synthétise ─────────────────────
let lastTTSTimestamp = 0;

export function startTTSListener(sessionId) {
  const ttsRef = ref(rtdb, `sessions/${sessionId}/ttsCommand`);

  const unsub = onValue(ttsRef, (snap) => {
    if (!snap.exists()) return;
    const { text, lang, timestamp } = snap.val();

    // Ignore les commandes déjà jouées
    if (timestamp <= lastTTSTimestamp) return;
    // Ignore si la commande a plus de 5 secondes (connexion lente)
    if (Date.now() - timestamp > 5_000) return;

    lastTTSTimestamp = timestamp;
    speak(text, lang);
  });

  // Retourne une fonction de nettoyage
  return () => off(ttsRef, "value");
}

// ── Synthèse vocale locale (Web Speech API) ───────────────
function speak(text, lang = "fr-FR") {
  if (!window.speechSynthesis) return;

  // Annule toute synthèse en cours avant de parler
  window.speechSynthesis.cancel();

  const u     = new SpeechSynthesisUtterance(text);
  u.lang      = lang;
  u.rate      = 1.15;
  u.pitch     = 1.0;
  u.volume    = 1.0;

  // Sélection de la meilleure voix française disponible
  const selectVoice = () => {
    const voices = window.speechSynthesis.getVoices();
    return voices.find(v => v.lang.startsWith("fr") && v.name.includes("Thomas"))  // macOS
        ?? voices.find(v => v.lang.startsWith("fr") && v.name.includes("Google"))  // Chrome
        ?? voices.find(v => v.lang.startsWith("fr"));                              // Fallback
  };

  // Les voix peuvent ne pas être encore chargées au premier appel
  const voice = selectVoice();
  if (voice) {
    u.voice = voice;
    window.speechSynthesis.speak(u);
  } else {
    // Attendre que les voix se chargent
    window.speechSynthesis.addEventListener("voiceschanged", () => {
      const v = selectVoice();
      if (v) u.voice = v;
      window.speechSynthesis.speak(u);
    }, { once: true });
  }
}
