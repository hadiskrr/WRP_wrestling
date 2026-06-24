// WRP — Moteur de règles UWW
// Calcule les points, tombé, fautes et passivité

// ── Indices MediaPipe Pose ──
const KP = {
  LEFT_SHOULDER: 11, RIGHT_SHOULDER: 12,
  LEFT_HIP: 23,      RIGHT_HIP: 24,
  LEFT_KNEE: 25,     RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,    RIGHT_ANKLE: 28,
};

// ── Utilitaires ──
function kp(pose, idx) {
  return pose[idx] ?? { x: 0, y: 0, z: 0, visibility: 0 };
}
function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function isStanding(pose) {
  const lH = kp(pose, KP.LEFT_HIP),  rH = kp(pose, KP.RIGHT_HIP);
  const lK = kp(pose, KP.LEFT_KNEE), rK = kp(pose, KP.RIGHT_KNEE);
  const lA = kp(pose, KP.LEFT_ANKLE),rA = kp(pose, KP.RIGHT_ANKLE);
  return (lH.y < lK.y && lK.y < lA.y) || (rH.y < rK.y && rK.y < rA.y);
}
function shoulderMidY(pose) {
  const ls = kp(pose, KP.LEFT_SHOULDER), rs = kp(pose, KP.RIGHT_SHOULDER);
  return (ls.y + rs.y) / 2;
}
function isFootOutside(pose, matCenter, matRadius) {
  for (const idx of [KP.LEFT_ANKLE, KP.RIGHT_ANKLE]) {
    const foot = kp(pose, idx);
    if (foot.visibility < 0.5) continue;
    if (Math.hypot(foot.x - matCenter.x, foot.y - matCenter.y) > matRadius) return true;
  }
  return false;
}

// ── État interne (pin + passivité) ──
const pinState     = {};
const passivState  = {};

// ── Détection Tombé (Pin) ──
function checkPin(matchId, redPose, bluePose, timestamp) {
  for (const [athlete, pose] of [["red", redPose], ["blue", bluePose]]) {
    const ls = kp(pose, KP.LEFT_SHOULDER), rs = kp(pose, KP.RIGHT_SHOULDER);
    const shouldersDown   = ls.y > 0.80 && rs.y > 0.80;
    const shouldersFlat   = Math.abs(ls.y - rs.y) < 0.08;
    if (shouldersDown && shouldersFlat) {
      const st = (pinState[matchId] ??= { athlete, frames: 0 });
      if (st.athlete !== athlete) { pinState[matchId] = { athlete, frames: 1 }; continue; }
      st.frames++;
      if (st.frames >= 30) { // ~1 seconde à 30fps
        delete pinState[matchId];
        return { pin: true, athlete };
      }
    } else if (pinState[matchId]?.athlete === athlete) {
      delete pinState[matchId];
    }
  }
  return null;
}

// ── Détection fautes ──
function detectFoul(matchId, redPose, bluePose, discipline) {
  if (discipline !== "greco") return null;
  const pairs = [["red", "blue"], ["blue", "red"]];
  for (const [attacker, defender] of pairs) {
    const aP = attacker === "red" ? redPose : bluePose;
    const dP = defender === "red" ? redPose : bluePose;
    const aLK = kp(aP, KP.LEFT_KNEE),  aRK = kp(aP, KP.RIGHT_KNEE);
    const dLK = kp(dP, KP.LEFT_KNEE),  dRK = kp(dP, KP.RIGHT_KNEE);
    const hooking = dist2D(aLK, dRK) < 0.12 || dist2D(aRK, dLK) < 0.12;
    if (hooking) return { foul: true, athlete: attacker, type: "greco_leg_hook", points: 1 };
  }
  return null;
}

// ── Calcul des points ──
function detectScore(matchId, redPose, bluePose, matCenter, matRadius, discipline) {
  const redStanding  = isStanding(redPose);
  const blueStanding = isStanding(bluePose);
  const redShY  = shoulderMidY(redPose);
  const blueShY = shoulderMidY(bluePose);

  // Step-out (1 pt)
  if (redStanding  && isFootOutside(redPose,  matCenter, matRadius))
    return { athlete: "blue", points: 1, technique: "step_out" };
  if (blueStanding && isFootOutside(bluePose, matCenter, matRadius))
    return { athlete: "red",  points: 1, technique: "step_out" };

  // Takedown (2 pts)
  if (!redStanding  && blueStanding)
    return { athlete: "blue", points: 2, technique: "takedown" };
  if (!blueStanding && redStanding)
    return { athlete: "red",  points: 2, technique: "takedown" };

  // Danger position (2 pts)
  if (!blueStanding && blueShY > 0.70 && blueShY <= 0.80)
    return { athlete: "red",  points: 2, technique: "danger" };
  if (!redStanding  && redShY  > 0.70 && redShY  <= 0.80)
    return { athlete: "blue", points: 2, technique: "danger" };

  return null;
}

// ── Passivité ──
const PASSIVITY_IDLE_MS  = 30_000;
const PASSIVITY_CLOCK_MS = 30_000;

function checkPassivity(matchId, timestamp, hadActivity) {
  const s = (passivState[matchId] ??= { lastActivity: timestamp });
  if (hadActivity) {
    s.lastActivity = timestamp;
    s.warningIssued = false;
    s.clockStart = null;
    return null;
  }
  const idle = timestamp - s.lastActivity;
  if (idle > PASSIVITY_IDLE_MS && !s.warningIssued) {
    s.warningIssued = true;
    s.clockStart    = timestamp;
    s.passiveAthlete = "red"; // l'IA détermine lequel est passif
    return { type: "warning", athlete: s.passiveAthlete };
  }
  if (s.clockStart && timestamp - s.clockStart >= PASSIVITY_CLOCK_MS) {
    const opponent = s.passiveAthlete === "red" ? "blue" : "red";
    s.warningIssued = false;
    s.clockStart    = null;
    s.lastActivity  = timestamp;
    return { type: "point", athlete: opponent };
  }
  return null;
}

// ── Vérification supériorité technique ──
export function checkSuperiority(scoreRed, scoreBlue, discipline) {
  const threshold = discipline === "libre" ? 10 : 8;
  if (scoreRed  - scoreBlue >= threshold) return "red";
  if (scoreBlue - scoreRed  >= threshold) return "blue";
  return null;
}

// ── Départage en cas d'égalité ──
export function resolveTie(events, foulsRed, foulsBlue) {
  const maxRed  = Math.max(0, ...events.filter(e => e.athlete === "red").map(e => e.points));
  const maxBlue = Math.max(0, ...events.filter(e => e.athlete === "blue").map(e => e.points));
  if (maxRed !== maxBlue) return maxRed > maxBlue ? "red" : "blue";
  if (foulsRed !== foulsBlue) return foulsRed < foulsBlue ? "red" : "blue";
  const last = [...events].sort((a, b) => b.timestamp - a.timestamp)[0];
  return last?.athlete ?? "red";
}

// ── Point d'entrée principal ──
export function processFrame({
  matchId, timestamp, redPose, bluePose,
  matCenter = { x: 0.5, y: 0.5 }, matRadius = 0.45,
  discipline = "libre", hadActivity = false
}) {
  const results = [];

  // 1. Fautes (priorité max)
  const foul = detectFoul(matchId, redPose, bluePose, discipline);
  if (foul) return [foul];

  // 2. Tombé
  const pin = checkPin(matchId, redPose, bluePose, timestamp);
  if (pin) return [pin];

  // 3. Points
  const score = detectScore(matchId, redPose, bluePose, matCenter, matRadius, discipline);
  if (score) { results.push(score); hadActivity = true; }

  // 4. Passivité
  const passiv = checkPassivity(matchId, timestamp, hadActivity);
  if (passiv) results.push(passiv);

  return results;
}
