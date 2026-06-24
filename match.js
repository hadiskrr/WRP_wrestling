// WRP — Logique du match (chrono, score, Firestore)

import { db, rtdb } from "./firebase-config.js";
import {
  doc, updateDoc, arrayUnion, serverTimestamp as fsTs, setDoc
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import {
  ref, set
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { broadcastTTS } from "./tts.js";
import { checkSuperiority, resolveTie } from "./rules-engine.js";

const PERIOD_S = 180; // 3 minutes

export class WRPMatch {
  constructor(matchId, sessionId, discipline) {
    this.matchId    = matchId;
    this.sessionId  = sessionId;
    this.discipline = discipline;
    this.scoreRed   = 0;
    this.scoreBlue  = 0;
    this.period     = 1;
    this.chrono     = PERIOD_S;
    this.running    = false;
    this.over       = false;
    this.events     = [];
    this.foulsRed   = 0;
    this.foulsBlue  = 0;
    this._interval  = null;
    this.onUpdate   = null; // callback UI
  }

  // ── Démarre le chrono ──
  start() {
    if (this.running || this.over) return;
    this.running = true;
    this._interval = setInterval(() => {
      this.chrono--;
      this._notifyUI();
      if (this.chrono <= 0) {
        clearInterval(this._interval);
        this._onPeriodEnd();
      }
    }, 1000);
    this._notifyUI();
  }

  pause() {
    this.running = false;
    clearInterval(this._interval);
    this._notifyUI();
  }

  reset() {
    clearInterval(this._interval);
    this.scoreRed = 0; this.scoreBlue = 0;
    this.period = 1; this.chrono = PERIOD_S;
    this.running = false; this.over = false;
    this.events = []; this.foulsRed = 0; this.foulsBlue = 0;
    this._notifyUI();
  }

  // ── Fin de période ──
  async _onPeriodEnd() {
    this.running = false;
    if (this.period === 1) {
      await broadcastTTS(this.sessionId, { type: "period_end" });
      this.period = 2;
      this.chrono = PERIOD_S;
      this._notifyUI();
      setTimeout(() => this.start(), 30_000); // 30s de pause
    } else {
      await this._finalizeMatch();
    }
  }

  // ── Fin de match ──
  async _finalizeMatch() {
    this.over = true;
    this.running = false;
    let winner = "draw";
    if (this.scoreRed > this.scoreBlue)       winner = "red";
    else if (this.scoreBlue > this.scoreRed)  winner = "blue";
    else winner = resolveTie(this.events, this.foulsRed, this.foulsBlue);

    this.winner = winner;
    await broadcastTTS(this.sessionId, {
      type: "match_end",
      winner: winner === "red" ? "rouge" : winner === "blue" ? "bleu" : "egal"
    });
    await updateDoc(doc(db, "matches", this.matchId), {
      result: winner, scoreRed: this.scoreRed, scoreBlue: this.scoreBlue,
      endedAt: fsTs()
    });
    this._notifyUI();
  }

  // ── Ajouter des points ──
  async addScore(athlete, points, technique) {
    if (this.over) return;
    if (athlete === "red")  this.scoreRed  += points;
    else                    this.scoreBlue += points;

    const event = {
      eventId: crypto.randomUUID(),
      matchId: this.matchId,
      athlete, points, technique,
      timestamp: Date.now() / 1000,
      confidence: 1.0
    };
    this.events.push(event);

    // Sync RTDB (temps réel)
    await set(ref(rtdb, `matches/${this.matchId}/liveState`), {
      scoreRed: this.scoreRed, scoreBlue: this.scoreBlue,
      period: this.period, chronoSeconds: this.chrono
    });

    // Firestore (persistance)
    await updateDoc(doc(db, "matches", this.matchId), {
      scoreRed: this.scoreRed, scoreBlue: this.scoreBlue,
      scoreEvents: arrayUnion(event)
    });

    // Annonce vocale
    const ath = athlete === "red" ? "rouge" : "bleu";
    await broadcastTTS(this.sessionId, { type: "score", athlete: ath, points, technique });

    // Vérifie supériorité technique
    const sup = checkSuperiority(this.scoreRed, this.scoreBlue, this.discipline);
    if (sup) {
      await broadcastTTS(this.sessionId, {
        type: "match_end",
        winner: sup === "red" ? "rouge" : "bleu"
      });
      await this._finalizeMatch();
    }

    this._notifyUI();
  }

  // ── Tombé ──
  async applyPin(athlete) {
    await broadcastTTS(this.sessionId, {
      type: "pin",
      athlete: athlete === "red" ? "rouge" : "bleu"
    });
    if (athlete === "red") this.scoreRed  += 10;
    else                   this.scoreBlue += 10;
    await this._finalizeMatch();
  }

  // ── Faute ──
  async applyFoul(athlete, foulType) {
    if (athlete === "red") this.foulsRed++;
    else                   this.foulsBlue++;
    const opponent = athlete === "red" ? "blue" : "red";
    await this.addScore(opponent, 1, "penalty");
    await broadcastTTS(this.sessionId, {
      type: "foul",
      athlete: athlete === "red" ? "rouge" : "bleu",
      description: foulType.replace(/_/g, " ")
    });
  }

  _notifyUI() {
    if (typeof this.onUpdate === "function") this.onUpdate(this.getState());
  }

  getState() {
    return {
      scoreRed:  this.scoreRed,
      scoreBlue: this.scoreBlue,
      period:    this.period,
      chrono:    this.chrono,
      running:   this.running,
      over:      this.over,
      winner:    this.winner,
      events:    this.events
    };
  }

  // ── Crée le document match dans Firestore ──
  static async createInFirestore(sessionId, discipline, redName, blueName) {
    const matchId = crypto.randomUUID();
    await setDoc(doc(db, "matches", matchId), {
      sessionId, discipline,
      redAthleteName: redName,
      blueAthleteName: blueName,
      scoreRed: 0, scoreBlue: 0,
      period: 1, chronoSeconds: PERIOD_S,
      result: "pending",
      startedAt: fsTs()
    });
    return matchId;
  }
}
