// WRP v2 — Logique du match (chrono, score, Firebase sync)
// Optimisations : < 200ms de latence, batching RTDB, resetSmoothing

import { db, rtdb } from "./firebase-config.js";
import {
  doc, updateDoc, arrayUnion, serverTimestamp as fsTs, setDoc
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import {
  ref, set, update as rtdbUpdate
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { broadcastTTS } from "./tts.js";
import { checkSuperiority, resolveTie, resetSmoothing, resetPassivity } from "./rules-engine.js";

// ── Constantes UWW ────────────────────────────────────────
const PERIOD_DURATION_S  = 180;  // 3 minutes par période
const INTER_PERIOD_MS    = 30_000; // 30s entre les périodes
const RTDB_THROTTLE_MS   = 120;  // max 1 écriture RTDB par 120ms

// ══════════════════════════════════════════════════════════
export class WRPMatch {

  constructor(matchId, sessionId, discipline) {
    this.matchId      = matchId;
    this.sessionId    = sessionId;
    this.discipline   = discipline;

    // Score
    this.scoreRed     = 0;
    this.scoreBlue    = 0;
    this.foulsRed     = 0;
    this.foulsBlue    = 0;

    // Chrono
    this.period       = 1;
    this.chrono       = PERIOD_DURATION_S;
    this.running      = false;
    this.over         = false;
    this.winner       = null;

    // Événements
    this.events       = [];

    // Interne
    this._interval    = null;
    this._lastRtdbWrite = 0;  // throttle

    // Callback UI — appelé à chaque changement d'état
    this.onUpdate     = null;
  }

  // ── Démarre le chrono ────────────────────────────────────
  start() {
    if (this.running || this.over) return;
    this.running   = true;
    this._interval = setInterval(() => this._tick(), 1000);
    this._notifyUI();
  }

  pause() {
    if (!this.running) return;
    this.running = false;
    clearInterval(this._interval);
    this._interval = null;
    this._notifyUI();
    this._syncRTDB(); // sync immédiate lors d'une pause
  }

  async reset() {
    this.pause();
    this.scoreRed   = 0;
    this.scoreBlue  = 0;
    this.foulsRed   = 0;
    this.foulsBlue  = 0;
    this.period     = 1;
    this.chrono     = PERIOD_DURATION_S;
    this.running    = false;
    this.over       = false;
    this.winner     = null;
    this.events     = [];
    resetSmoothing(this.matchId);
    resetPassivity(this.matchId);
    this._notifyUI();
    await this._syncRTDB(true);
  }

  // ── Tick interne (chaque seconde) ────────────────────────
  _tick() {
    this.chrono--;
    this._notifyUI();
    this._syncRTDB(); // throttlé
    if (this.chrono <= 0) {
      clearInterval(this._interval);
      this._interval = null;
      this._onPeriodEnd();
    }
  }

  // ── Fin de période ───────────────────────────────────────
  async _onPeriodEnd() {
    this.running = false;

    if (this.period === 1) {
      await broadcastTTS(this.sessionId, { type: "period_end" });
      this.period = 2;
      this.chrono = PERIOD_DURATION_S;
      this._notifyUI();
      await this._syncRTDB(true);

      // Pause inter-période — reprend automatiquement après 30s
      this._interPeriodTimeout = setTimeout(() => this.start(), INTER_PERIOD_MS);
    } else {
      await this._finalizeMatch();
    }
  }

  // ── Finalisation ─────────────────────────────────────────
  async _finalizeMatch() {
    this.over    = true;
    this.running = false;

    // Détermine le vainqueur
    if      (this.scoreRed  > this.scoreBlue) this.winner = "red";
    else if (this.scoreBlue > this.scoreRed)  this.winner = "blue";
    else    this.winner = resolveTie(this.events, this.foulsRed, this.foulsBlue);

    const winnerFR = this.winner === "red" ? "rouge"
                   : this.winner === "blue" ? "bleu" : "egal";

    await broadcastTTS(this.sessionId, { type: "match_end", winner: winnerFR });

    // Écriture Firestore finale
    await updateDoc(doc(db, "matches", this.matchId), {
      result:    this.winner,
      scoreRed:  this.scoreRed,
      scoreBlue: this.scoreBlue,
      endedAt:   fsTs()
    });

    // RTDB sync finale
    await this._syncRTDB(true);

    this._notifyUI();
  }

  // ── Ajouter des points ───────────────────────────────────
  async addScore(athlete, points, technique, confidence = 1.0) {
    if (this.over) return;

    if (athlete === "red") this.scoreRed  += points;
    else                   this.scoreBlue += points;

    const event = {
      eventId:    crypto.randomUUID(),
      matchId:    this.matchId,
      athlete,
      points,
      technique,
      timestamp:  Date.now() / 1000,
      confidence,
      period:     this.period,
      chronoLeft: this.chrono
    };
    this.events.push(event);

    // RTDB — temps réel (non throttlé sur un score)
    await this._syncRTDB(true);

    // Firestore — persistance (non bloquant pour latence < 200ms)
    updateDoc(doc(db, "matches", this.matchId), {
      scoreRed:    this.scoreRed,
      scoreBlue:   this.scoreBlue,
      scoreEvents: arrayUnion(event)
    }).catch(console.warn);

    // TTS
    const ath = athlete === "red" ? "rouge" : "bleu";
    broadcastTTS(this.sessionId, { type: "score", athlete: ath, points, technique });

    // Vérifie supériorité technique
    const sup = checkSuperiority(this.scoreRed, this.scoreBlue, this.discipline);
    if (sup) {
      broadcastTTS(this.sessionId, {
        type: "match_end",
        winner: sup === "red" ? "rouge" : "bleu"
      });
      await this._finalizeMatch();
    }

    this._notifyUI();
  }

  // ── Tombé ────────────────────────────────────────────────
  async applyPin(athlete) {
    if (this.over) return;
    const ath = athlete === "red" ? "rouge" : "bleu";
    broadcastTTS(this.sessionId, { type: "pin", athlete: ath });

    if (athlete === "red") this.scoreRed  += 10;
    else                   this.scoreBlue += 10;

    const event = {
      eventId:   crypto.randomUUID(),
      matchId:   this.matchId,
      athlete,
      points:    10,
      technique: "pin",
      timestamp: Date.now() / 1000,
      confidence: 1.0,
      period:    this.period,
      chronoLeft: this.chrono
    };
    this.events.push(event);

    await this._finalizeMatch();
  }

  // ── Faute ────────────────────────────────────────────────
  async applyFoul(athlete, foulType) {
    if (this.over) return;
    if (athlete === "red") this.foulsRed++;
    else                   this.foulsBlue++;

    const opponent = athlete === "red" ? "blue" : "red";
    await this.addScore(opponent, 1, "penalty");

    const ath = athlete === "red" ? "rouge" : "bleu";
    broadcastTTS(this.sessionId, {
      type: "foul",
      athlete: ath,
      description: foulType.replace(/_/g, " ")
    });
  }

  // ── Avertissement passivité ──────────────────────────────
  async applyPassivityWarning(passiveAthlete) {
    const ath = passiveAthlete === "red" ? "rouge" : "bleu";
    broadcastTTS(this.sessionId, { type: "passivity_warning", athlete: ath });
    this._notifyUI();
  }

  async applyPassivityPoint(beneficiary) {
    await this.addScore(beneficiary, 1, "passivity_point");
    const ath = beneficiary === "red" ? "rouge" : "bleu";
    broadcastTTS(this.sessionId, { type: "passivity_point", athlete: ath });
  }

  // ── Sync RTDB throttlée ──────────────────────────────────
  async _syncRTDB(force = false) {
    const now = Date.now();
    if (!force && now - this._lastRtdbWrite < RTDB_THROTTLE_MS) return;
    this._lastRtdbWrite = now;

    // Un seul `set` atomique → latence minimale
    await rtdbUpdate(ref(rtdb, `matches/${this.matchId}/liveState`), {
      scoreRed:   this.scoreRed,
      scoreBlue:  this.scoreBlue,
      foulsRed:   this.foulsRed,
      foulsBlue:  this.foulsBlue,
      period:     this.period,
      chronoSeconds: this.chrono,
      running:    this.running,
      over:       this.over,
      winner:     this.winner ?? null,
      updatedAt:  Date.now()
    });
  }

  // ── Callback UI ──────────────────────────────────────────
  _notifyUI() {
    if (typeof this.onUpdate === "function") this.onUpdate(this.getState());
  }

  getState() {
    return {
      scoreRed:   this.scoreRed,
      scoreBlue:  this.scoreBlue,
      foulsRed:   this.foulsRed,
      foulsBlue:  this.foulsBlue,
      period:     this.period,
      chrono:     this.chrono,
      running:    this.running,
      over:       this.over,
      winner:     this.winner,
      events:     [...this.events]
    };
  }

  // ── Crée le document match dans Firestore ────────────────
  static async createInFirestore(sessionId, discipline, redName, blueName) {
    const matchId = crypto.randomUUID();
    await setDoc(doc(db, "matches", matchId), {
      sessionId,
      discipline,
      redAthleteName:  redName,
      blueAthleteName: blueName,
      scoreRed:  0,
      scoreBlue: 0,
      foulsRed:  0,
      foulsBlue: 0,
      period:    1,
      chronoSeconds: PERIOD_DURATION_S,
      result:    "pending",
      startedAt: fsTs()
    });
    return matchId;
  }
}
