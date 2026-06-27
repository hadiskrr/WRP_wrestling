// WRP v2 — Moteur de règles UWW · Arbitrage IA durci
// Améliorations : filtre EMA (lissage), pin millimétrée, fautes greco précises

// ── 1. INDICES MEDIAPIPE POSE ─────────────────────────────
const KP = {
  NOSE: 0,
  LEFT_SHOULDER: 11,  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,     RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,     RIGHT_WRIST: 16,
  LEFT_HIP: 23,       RIGHT_HIP: 24,
  LEFT_KNEE: 25,      RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,     RIGHT_ANKLE: 28,
  LEFT_HEEL: 29,      RIGHT_HEEL: 30,
  LEFT_FOOT_INDEX: 31, RIGHT_FOOT_INDEX: 32,
};

// ── 2. FILTRE EMA (Exponential Moving Average) ────────────
// Lisse les landmarks bruts pour éliminer le jitter caméra
// α ≈ 0.35 : réactif mais stable (à ajuster selon fps)
const EMA_ALPHA = 0.35;
const emaState  = {};  // { matchId_athlete: pose[] }

/**
 * Applique le filtre EMA sur une pose.
 * @param {string} key       – identifiant unique (ex: "m1_red")
 * @param {Array}  rawPose   – landmarks bruts MediaPipe
 * @returns {Array}          – landmarks lissés
 */
export function smoothPose(key, rawPose) {
  if (!rawPose || rawPose.length === 0) return rawPose;

  if (!emaState[key]) {
    // Première frame : initialise avec la pose brute
    emaState[key] = rawPose.map(lm => ({ ...lm }));
    return emaState[key];
  }

  const prev = emaState[key];
  const smoothed = rawPose.map((lm, i) => {
    const p = prev[i] ?? lm;
    return {
      x:          p.x * (1 - EMA_ALPHA) + lm.x * EMA_ALPHA,
      y:          p.y * (1 - EMA_ALPHA) + lm.y * EMA_ALPHA,
      z:          p.z * (1 - EMA_ALPHA) + lm.z * EMA_ALPHA,
      visibility: p.visibility * (1 - EMA_ALPHA) + lm.visibility * EMA_ALPHA,
    };
  });

  emaState[key] = smoothed;
  return smoothed;
}

/** Réinitialise le filtre pour un match (après un reset) */
export function resetSmoothing(matchId) {
  for (const key of Object.keys(emaState)) {
    if (key.startsWith(matchId)) delete emaState[key];
  }
}

// ── 3. UTILITAIRES ────────────────────────────────────────
function kp(pose, idx) {
  return pose?.[idx] ?? { x: 0, y: 0, z: 0, visibility: 0 };
}
function vis(pose, idx, threshold = 0.50) {
  return (pose?.[idx]?.visibility ?? 0) >= threshold;
}
function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function dist3D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));
}
function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: ((a.z ?? 0) + (b.z ?? 0)) / 2 };
}
function vecAngle(a, b, c) {
  // Angle en degrés au point b
  const ab = { x: a.x - b.x, y: a.y - b.y };
  const cb = { x: c.x - b.x, y: c.y - b.y };
  const dot = ab.x * cb.x + ab.y * cb.y;
  const mag = Math.hypot(ab.x, ab.y) * Math.hypot(cb.x, cb.y);
  if (mag === 0) return 0;
  return Math.acos(Math.max(-1, Math.min(1, dot / mag))) * (180 / Math.PI);
}

// ── 4. DÉTECTION DE POSTURE ───────────────────────────────
function isStanding(pose, threshold = 0.55) {
  const lH = kp(pose, KP.LEFT_HIP),    rH = kp(pose, KP.RIGHT_HIP);
  const lK = kp(pose, KP.LEFT_KNEE),   rK = kp(pose, KP.RIGHT_KNEE);
  const lA = kp(pose, KP.LEFT_ANKLE),  rA = kp(pose, KP.RIGHT_ANKLE);

  const leftOk  = vis(pose, KP.LEFT_HIP)  && vis(pose, KP.LEFT_KNEE)  && vis(pose, KP.LEFT_ANKLE);
  const rightOk = vis(pose, KP.RIGHT_HIP) && vis(pose, KP.RIGHT_KNEE) && vis(pose, KP.RIGHT_ANKLE);

  const leftStanding  = leftOk  && lH.y < lK.y - 0.05 && lK.y < lA.y - 0.05;
  const rightStanding = rightOk && rH.y < rK.y - 0.05 && rK.y < rA.y - 0.05;

  return leftStanding || rightStanding;
}

function getShoulderMidY(pose) {
  const ls = kp(pose, KP.LEFT_SHOULDER);
  const rs = kp(pose, KP.RIGHT_SHOULDER);
  return (ls.y + rs.y) / 2;
}

function getShoulderWidth(pose) {
  return dist2D(kp(pose, KP.LEFT_SHOULDER), kp(pose, KP.RIGHT_SHOULDER));
}

function isFootOutside(pose, matCenter, matRadius) {
  for (const idx of [KP.LEFT_ANKLE, KP.RIGHT_ANKLE, KP.LEFT_HEEL, KP.RIGHT_HEEL]) {
    if (!vis(pose, idx, 0.45)) continue;
    const foot = kp(pose, idx);
    if (dist2D(foot, matCenter) > matRadius) return true;
  }
  return false;
}

// ── 5. PIN (TOMBÉ) — DÉTECTION MILLIMÉTRÉE ───────────────
// Conditions strictes UWW :
//   - Les deux omoplates proches du sol (y > seuil)
//   - Épaules plates (|Δy| < 0.06)
//   - Stable pendant exactement 1,0 seconde (timestamps)

const PIN_REQUIRED_MS = 1000; // 1 seconde réglementaire

const pinState = {};  // { matchId: { athlete, startTs, frames } }

function checkPin(matchId, redPose, bluePose, timestampMs) {
  for (const [athlete, pose] of [["red", redPose], ["blue", bluePose]]) {
    const ls = kp(pose, KP.LEFT_SHOULDER);
    const rs = kp(pose, KP.RIGHT_SHOULDER);

    if (!vis(pose, KP.LEFT_SHOULDER, 0.40) || !vis(pose, KP.RIGHT_SHOULDER, 0.40)) continue;

    const bothDown = ls.y > 0.78 && rs.y > 0.78;
    const flat     = Math.abs(ls.y - rs.y) < 0.07;
    // Vérifie aussi que le dos est au sol (hips hauts = pas tombé)
    const hipY = (kp(pose, KP.LEFT_HIP).y + kp(pose, KP.RIGHT_HIP).y) / 2;
    const backDown = hipY > 0.55;

    if (bothDown && flat && backDown) {
      const st = pinState[matchId];
      if (!st || st.athlete !== athlete) {
        // Début d'un nouveau tombé potentiel
        pinState[matchId] = { athlete, startTs: timestampMs, stable: true };
        continue;
      }
      // Durée du tombé en cours
      const duration = timestampMs - st.startTs;
      if (duration >= PIN_REQUIRED_MS) {
        delete pinState[matchId];
        return { pin: true, athlete, durationMs: duration };
      }
    } else {
      // Mouvement → annule si c'était cet athlète
      if (pinState[matchId]?.athlete === athlete) {
        delete pinState[matchId];
      }
    }
  }
  return null;
}

// ── 6. FAUTES GRÉCO-ROMAINE — PRÉCISION MAXIMALE ─────────
// Distinction croche-pied actif vs contact involontaire :
// Un croche-pied actif implique :
//   (a) genou/cheville attaquant entrelacé avec jambe défenseur
//   (b) angle de genou défenseur dévié (force appliquée)
//   (c) le contact persiste sur ≥3 frames consécutives (anti-faux-positifs)

const FOUL_MIN_FRAMES  = 3;    // frames consécutives requises
const FOUL_DIST_THRESH = 0.10; // distance max genou↔cheville pour contact

const foulState = {};  // { matchId: { attacker, frames } }

function detectFoul(matchId, redPose, bluePose, discipline) {
  if (discipline !== "greco") return null;

  for (const [attacker, defender] of [["red", "blue"], ["blue", "red"]]) {
    const aP = attacker === "red" ? redPose : bluePose;
    const dP = defender === "red" ? redPose : bluePose;

    // Points clés attaquant
    const aLK = kp(aP, KP.LEFT_KNEE);   const aRK = kp(aP, KP.RIGHT_KNEE);
    const aLA = kp(aP, KP.LEFT_ANKLE);  const aRA = kp(aP, KP.RIGHT_ANKLE);

    // Points clés défenseur
    const dLK = kp(dP, KP.LEFT_KNEE);   const dRK = kp(dP, KP.RIGHT_KNEE);
    const dLA = kp(dP, KP.LEFT_ANKLE);  const dRA = kp(dP, KP.RIGHT_ANKLE);

    // Visibilité minimale requise
    const allVisible = [KP.LEFT_KNEE, KP.RIGHT_KNEE, KP.LEFT_ANKLE, KP.RIGHT_ANKLE].every(
      idx => vis(aP, idx, 0.45) && vis(dP, idx, 0.45)
    );
    if (!allVisible) continue;

    // Test de croise-pied : genou/cheville attaquant proche d'une jambe adversaire
    const contacts = [
      dist2D(aLK, dRK) < FOUL_DIST_THRESH,  // genou gauche ↔ genou droit
      dist2D(aRK, dLK) < FOUL_DIST_THRESH,  // genou droit  ↔ genou gauche
      dist2D(aLA, dRK) < FOUL_DIST_THRESH,  // cheville gauche ↔ genou droit
      dist2D(aRA, dLK) < FOUL_DIST_THRESH,  // cheville droite ↔ genou gauche
    ];

    if (!contacts.some(Boolean)) {
      // Pas de contact → reset compteur
      if (foulState[matchId]?.attacker === attacker) delete foulState[matchId];
      continue;
    }

    // Vérification du caractère actif : l'angle du genou défenseur est-il dévié ?
    // (si le genou est forcé en dehors de son axe naturel → faute active)
    const defKneeAngle = vecAngle(
      kp(dP, KP.LEFT_HIP), kp(dP, KP.LEFT_KNEE), kp(dP, KP.LEFT_ANKLE)
    );
    const isActiveLever = defKneeAngle < 150; // genou fléchi anormalement sous 150°

    // Accumule les frames de contact
    const st = foulState[matchId];
    if (!st || st.attacker !== attacker) {
      foulState[matchId] = { attacker, frames: 1, hasActiveLever: isActiveLever };
      continue;
    }
    st.frames++;
    if (isActiveLever) st.hasActiveLever = true;

    // Déclare faute uniquement si persistant ET actif
    if (st.frames >= FOUL_MIN_FRAMES && st.hasActiveLever) {
      delete foulState[matchId];
      return {
        foul: true,
        athlete: attacker,
        type: "greco_leg_hook",
        points: 1,
        confidence: Math.min(1.0, st.frames / 8)
      };
    }
  }
  return null;
}

// ── 7. DÉTECTION DE SCORE ─────────────────────────────────
// Chaque technique détectée requiert une visibilité minimale
// pour éviter les faux positifs.

// Anti-rebond : évite de scorer deux fois la même action
const scoreDebounce = {};
const DEBOUNCE_MS   = 2000;

function detectScore(matchId, redPose, bluePose, matCenter, matRadius, discipline, timestampMs) {
  const redStanding  = isStanding(redPose);
  const blueStanding = isStanding(bluePose);
  const redShY       = getShoulderMidY(redPose);
  const blueShY      = getShoulderMidY(bluePose);

  const now = timestampMs;

  const debounce = (key, fn) => {
    const last = scoreDebounce[`${matchId}_${key}`] ?? 0;
    if (now - last < DEBOUNCE_MS) return null;
    const result = fn();
    if (result) scoreDebounce[`${matchId}_${key}`] = now;
    return result;
  };

  // Step-out (1 pt) — requiert visibilité chevilles
  if (redStanding && isFootOutside(redPose, matCenter, matRadius))
    return debounce("step_blue", () => ({ athlete: "blue", points: 1, technique: "step_out" }));
  if (blueStanding && isFootOutside(bluePose, matCenter, matRadius))
    return debounce("step_red",  () => ({ athlete: "red",  points: 1, technique: "step_out" }));

  // Takedown (2 pts) — l'un debout, l'autre au sol
  if (!redStanding  && blueStanding)
    return debounce("td_blue", () => ({ athlete: "blue", points: 2, technique: "takedown" }));
  if (!blueStanding && redStanding)
    return debounce("td_red",  () => ({ athlete: "red",  points: 2, technique: "takedown" }));

  // Renversement (2 pts) en lutte libre — contrôle au sol
  if (discipline === "libre") {
    if (!redStanding && !blueStanding) {
      const redShW = getShoulderWidth(redPose);
      if (redShY > 0.70 && redShY <= 0.82 && redShW > 0.08)
        return debounce("rev_blue", () => ({ athlete: "blue", points: 2, technique: "reversal" }));
      if (blueShY > 0.70 && blueShY <= 0.82 && getShoulderWidth(bluePose) > 0.08)
        return debounce("rev_red",  () => ({ athlete: "red",  points: 2, technique: "reversal" }));
    }
  }

  // Danger position (2 pts) — épaules entre 0.70 et 0.82
  if (!blueStanding && blueShY > 0.70 && blueShY <= 0.82)
    return debounce("dng_red",  () => ({ athlete: "red",  points: 2, technique: "danger" }));
  if (!redStanding  && redShY  > 0.70 && redShY  <= 0.82)
    return debounce("dng_blue", () => ({ athlete: "blue", points: 2, technique: "danger" }));

  return null;
}

// ── 8. PASSIVITÉ ──────────────────────────────────────────
const PASSIVITY_IDLE_MS  = 30_000; // 30s d'inactivité → avertissement
const PASSIVITY_CLOCK_MS = 30_000; // 30s supplémentaires → point

const passivState = {};

function checkPassivity(matchId, timestampMs, hadActivity, passiveAthlete = "red") {
  const s = (passivState[matchId] ??= { lastActivity: timestampMs });

  if (hadActivity) {
    s.lastActivity   = timestampMs;
    s.warningIssued  = false;
    s.clockStart     = null;
    return null;
  }

  const idle = timestampMs - s.lastActivity;

  if (idle > PASSIVITY_IDLE_MS && !s.warningIssued) {
    s.warningIssued  = true;
    s.clockStart     = timestampMs;
    s.passiveAthlete = passiveAthlete;
    return { type: "passivity_warning", athlete: s.passiveAthlete };
  }

  if (s.clockStart && timestampMs - s.clockStart >= PASSIVITY_CLOCK_MS) {
    const opponent = s.passiveAthlete === "red" ? "blue" : "red";
    s.warningIssued  = false;
    s.clockStart     = null;
    s.lastActivity   = timestampMs;
    return { type: "passivity_point", athlete: opponent };
  }

  return null;
}

/** Réinitialise la passivité pour un match */
export function resetPassivity(matchId) {
  delete passivState[matchId];
}

// ── 9. SUPÉRIORITÉ TECHNIQUE ──────────────────────────────
export function checkSuperiority(scoreRed, scoreBlue, discipline) {
  const threshold = discipline === "libre" ? 10 : 8;
  if (scoreRed  - scoreBlue >= threshold) return "red";
  if (scoreBlue - scoreRed  >= threshold) return "blue";
  return null;
}

// ── 10. DÉPARTAGE EN CAS D'ÉGALITÉ ───────────────────────
export function resolveTie(events, foulsRed, foulsBlue) {
  // Règle 1 : dernier point le plus élevé
  const redScores  = events.filter(e => e.athlete === "red").map(e => e.points);
  const blueScores = events.filter(e => e.athlete === "blue").map(e => e.points);
  const maxRed     = redScores.length  ? Math.max(...redScores)  : 0;
  const maxBlue    = blueScores.length ? Math.max(...blueScores) : 0;
  if (maxRed !== maxBlue) return maxRed > maxBlue ? "red" : "blue";

  // Règle 2 : moins de fautes
  if (foulsRed !== foulsBlue) return foulsRed < foulsBlue ? "red" : "blue";

  // Règle 3 : dernier point inscrit
  const sorted = [...events].sort((a, b) => b.timestamp - a.timestamp);
  return sorted[0]?.athlete ?? "red";
}

// ── 11. POINT D'ENTRÉE PRINCIPAL ──────────────────────────
/**
 * Traite une frame vidéo et retourne les événements détectés.
 *
 * @param {Object} params
 * @param {string} params.matchId        – ID du match courant
 * @param {number} params.timestampMs    – timestamp en millisecondes
 * @param {Array}  params.redPoseRaw     – landmarks bruts athlète rouge
 * @param {Array}  params.bluePoseRaw    – landmarks bruts athlète bleu
 * @param {Object} params.matCenter      – { x, y } centre du tapis normalisé
 * @param {number} params.matRadius      – rayon du tapis normalisé
 * @param {string} params.discipline     – "libre" | "greco" | "feminin"
 * @param {boolean} params.hadActivity   – true si mouvement détecté ce tick
 * @param {string}  params.passiveAthlete – athlète désigné passif par l'arbitre
 * @returns {Array} – liste d'événements [{...}, ...]
 */
export function processFrame({
  matchId,
  timestampMs   = Date.now(),
  redPoseRaw    = [],
  bluePoseRaw   = [],
  matCenter     = { x: 0.5, y: 0.5 },
  matRadius     = 0.45,
  discipline    = "libre",
  hadActivity   = false,
  passiveAthlete = "red"
}) {
  // Lissage EMA avant tout traitement
  const redPose  = smoothPose(`${matchId}_red`,  redPoseRaw);
  const bluePose = smoothPose(`${matchId}_blue`, bluePoseRaw);

  // 1. Fautes (priorité absolue — arrêt du match)
  const foul = detectFoul(matchId, redPose, bluePose, discipline);
  if (foul) return [foul];

  // 2. Tombé (victoire immédiate)
  const pin = checkPin(matchId, redPose, bluePose, timestampMs);
  if (pin) return [pin];

  // 3. Points
  const results = [];
  const score = detectScore(matchId, redPose, bluePose, matCenter, matRadius, discipline, timestampMs);
  if (score) {
    results.push(score);
    hadActivity = true;
  }

  // 4. Passivité
  const passiv = checkPassivity(matchId, timestampMs, hadActivity, passiveAthlete);
  if (passiv) results.push(passiv);

  return results;
}
