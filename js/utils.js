// ============================================================
// Shared utilities & Firebase helpers
// ============================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import {
  getFirestore, collection, doc, getDoc, getDocs, setDoc, addDoc,
  updateDoc, deleteDoc, query, where, orderBy, onSnapshot, serverTimestamp,
  writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

const cfg = window.__APP_CONFIG__;
if (!cfg) {
  alert("Missing firebase-config.js — please configure first.");
  throw new Error("Missing config");
}

const app = initializeApp(cfg.firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);

// Re-export firestore + auth helpers for use in other modules
export {
  app, db, auth,
  collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc,
  query, where, orderBy, onSnapshot, serverTimestamp, writeBatch,
  signInWithEmailAndPassword, signOut, onAuthStateChanged
};

// ============================================================
// Session helpers
// ----------------------------------------------------------------
// Students authenticate against per-workshop access codes / IDs;
// we just stash a flag in sessionStorage after they enter the
// correct credential — no Firebase Auth involved for them.
//
// Admins authenticate via Firebase Authentication (email/password).
// `getRole()` reads from sessionStorage for students, and from the
// `auth.currentUser` object for admins. Callers should await
// `waitForAuthReady()` before checking the admin role on first load,
// because Firebase restores the session asynchronously.
// ============================================================
let _authReady = false;
let _authReadyResolvers = [];
onAuthStateChanged(auth, (user) => {
  _authReady = true;
  if (user) {
    sessionStorage.setItem("pe_role", "admin");
    sessionStorage.setItem("pe_admin_email", user.email || "");
  } else if (sessionStorage.getItem("pe_role") === "admin") {
    // Firebase says we're logged out — clear our local flag too.
    sessionStorage.removeItem("pe_role");
    sessionStorage.removeItem("pe_admin_email");
  }
  _authReadyResolvers.forEach(fn => fn(user));
  _authReadyResolvers = [];
});

export function waitForAuthReady() {
  if (_authReady) return Promise.resolve(auth.currentUser);
  return new Promise(resolve => _authReadyResolvers.push(resolve));
}

export const session = {
  setStudent(workshopId, studentId, name) {
    sessionStorage.setItem("pe_role", "student");
    sessionStorage.setItem("pe_workshop", workshopId);
    sessionStorage.setItem("pe_student", studentId);
    sessionStorage.setItem("pe_name", name);
  },
  // Kept for backward compatibility — admin role is now derived from
  // Firebase Auth, but we still mirror it into sessionStorage so the
  // rest of the app can use the same `getRole()` API as before.
  setAdmin() {
    sessionStorage.setItem("pe_role", "admin");
  },
  getRole() { return sessionStorage.getItem("pe_role"); },
  getWorkshop() { return sessionStorage.getItem("pe_workshop"); },
  getStudent() { return sessionStorage.getItem("pe_student"); },
  getName() { return sessionStorage.getItem("pe_name"); },
  getAdminEmail() { return sessionStorage.getItem("pe_admin_email"); },
  async clear() {
    // If an admin is signed in, sign them out of Firebase too.
    if (auth.currentUser) {
      try { await signOut(auth); } catch (e) { /* ignore */ }
    }
    sessionStorage.clear();
    window.location.href = "index.html";
  }
};

// ============================================================
// DOM helpers
// ============================================================
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (k === "class") node.className = v;
    else if (k === "html") node.innerHTML = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, v);
  });
  (Array.isArray(children) ? children : [children]).forEach(c => {
    if (c == null) return;
    node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  });
  return node;
}

export function escapeHtml(str) {
  if (str == null) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function flash(message, type = "info", containerSel = "#flash") {
  const c = document.querySelector(containerSel);
  if (!c) return alert(message);
  c.innerHTML = `<div class="alert alert-${type}">${escapeHtml(message)}</div>`;
  setTimeout(() => { c.innerHTML = ""; }, 5000);
}

// ============================================================
// Random shuffle (Fisher-Yates) for assignment generation
// ============================================================
export function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ============================================================
// Generate fair random assignments.
// Each student is assigned `k` other students to evaluate.
// Each student receives evaluations from approximately k others.
// ============================================================
export function generateAssignments(students, k) {
  const n = students.length;
  if (n < k + 1) {
    throw new Error(`Need at least ${k + 1} students for ${k} evaluators each.`);
  }

  const assignments = [];
  const receivedCount = Object.fromEntries(students.map(s => [s.id, 0]));

  // For each student, pick k others to evaluate, balancing received load.
  for (const evaluator of students) {
    // Candidates: all other students sorted by how many they've already received (ascending)
    const candidates = students
      .filter(s => s.id !== evaluator.id)
      .sort((a, b) => receivedCount[a.id] - receivedCount[b.id] + (Math.random() - 0.5) * 0.1);

    const chosen = candidates.slice(0, k);
    for (const presenter of chosen) {
      assignments.push({
        evaluatorId: evaluator.id,
        evaluatorName: evaluator.name,
        presenterId: presenter.id,
        presenterName: presenter.name,
        completed: false
      });
      receivedCount[presenter.id]++;
    }
  }
  return assignments;
}

// ============================================================
// Compute student final marks given workshop config + data
// Returns map studentId -> { peerMarks, evalMarks, totalMarks, breakdown }
// ============================================================
export function computeMarks(workshop, students, assignments) {
  const settings = workshop.settings;
  const totalMax = settings.totalMarks;
  const peerMaxShare = settings.peerMarks;
  const evalMaxShare = settings.submissionMarks;

  // 1. Rubric max points
  const rubricMax = workshop.rubric.reduce(
    (sum, c) => sum + Math.max(...c.levels.map(l => Number(l.points) || 0)),
    0
  );

  const results = {};
  for (const s of students) {
    results[s.id] = {
      studentId: s.id,
      name: s.name,
      received: [], // evaluations received by this student
      given: [],    // evaluations they gave
      peerMarks: 0,
      evalMarks: 0,
      totalMarks: 0,
      breakdown: {}
    };
  }

  for (const a of assignments) {
    if (results[a.evaluatorId]) results[a.evaluatorId].given.push(a);
    if (results[a.presenterId]) results[a.presenterId].received.push(a);
  }

  // 2. Peer marks: average of points received, scaled to peerMaxShare
  for (const sid of Object.keys(results)) {
    const r = results[sid];
    const completed = r.received.filter(a => a.completed);
    if (completed.length === 0 || rubricMax === 0) {
      r.peerMarks = 0;
    } else {
      const totalPts = completed.reduce((sum, a) => {
        const evalSum = (a.scores || []).reduce((s, sc) => s + (Number(sc.points) || 0), 0);
        return sum + evalSum;
      }, 0);
      const avgPts = totalPts / completed.length;
      r.peerMarks = (avgPts / rubricMax) * peerMaxShare;
    }
    r.breakdown.peerEvalsReceived = completed.length;
    r.breakdown.peerEvalsExpected = r.received.length;
  }

  // 3. Evaluation marks: based on completion + reasons + consistency
  // For each evaluator:
  //   - completionRatio: completed / total assigned
  //   - reasonRatio: fraction of scores with non-empty reason
  //   - consistency: how close their scores are to the cohort's average for the same presenter
  for (const sid of Object.keys(results)) {
    const r = results[sid];
    const assigned = r.given;
    const totalGiven = assigned.length;
    if (totalGiven === 0) {
      r.evalMarks = 0;
      r.breakdown.completionRatio = 0;
      r.breakdown.reasonRatio = 0;
      r.breakdown.consistencyRatio = 0;
      continue;
    }
    const completed = assigned.filter(a => a.completed);
    const completionRatio = completed.length / totalGiven;

    // reasonRatio — graded score per slot, encouraging at least a sentence
    let totalSlots = 0, reasonScoreSum = 0;
    for (const a of completed) {
      for (const sc of (a.scores || [])) {
        totalSlots++;
        reasonScoreSum += scoreReason(sc.reason);
      }
    }
    const reasonRatio = totalSlots > 0 ? reasonScoreSum / totalSlots : 0;

    // consistency: for each evaluation completed by this student,
    // compare its total to the AVERAGE total given by all evaluators of the same presenter
    let consistencyScore = 0;
    let consistencyCount = 0;
    for (const a of completed) {
      const presenter = results[a.presenterId];
      if (!presenter) continue;
      const allOtherEvals = presenter.received.filter(x => x.completed && x.evaluatorId !== sid);
      if (allOtherEvals.length === 0) continue;
      const myTotal = (a.scores || []).reduce((s, sc) => s + (Number(sc.points) || 0), 0);
      const otherAvg = allOtherEvals.reduce((sum, x) => {
        return sum + (x.scores || []).reduce((s, sc) => s + (Number(sc.points) || 0), 0);
      }, 0) / allOtherEvals.length;
      // closer to average = higher score, normalized by rubric max
      const diff = Math.abs(myTotal - otherAvg);
      const normalized = rubricMax > 0 ? Math.max(0, 1 - diff / rubricMax) : 1;
      consistencyScore += normalized;
      consistencyCount++;
    }
    const consistencyRatio = consistencyCount > 0 ? consistencyScore / consistencyCount : 1;

    // Weights: completion 50%, reasons 25%, consistency 25%
    const evalQuality =
      0.5 * completionRatio +
      0.25 * reasonRatio +
      0.25 * consistencyRatio;

    r.evalMarks = evalQuality * evalMaxShare;
    r.breakdown.completionRatio = completionRatio;
    r.breakdown.reasonRatio = reasonRatio;
    r.breakdown.consistencyRatio = consistencyRatio;
    r.breakdown.evalQuality = evalQuality;
  }

  // 4. Subtotal from peer system (peer marks + eval marks, capped at totalMax)
  for (const sid of Object.keys(results)) {
    const r = results[sid];
    r.peerSystemMark = Math.min(totalMax, r.peerMarks + r.evalMarks);
    r.peerMarks = round2(r.peerMarks);
    r.evalMarks = round2(r.evalMarks);
    r.peerSystemMark = round2(r.peerSystemMark);
  }

  // 5. Final mark: weighted blend of peer-system mark and teacher mark.
  //    Teacher mark and weights are optional. If no teacher mark is recorded
  //    for a student, the peer-system mark is used as-is.
  const teacherMarks = workshop.teacherMarks || {}; // { studentId: { mark, comment } }
  const peerWeight = (settings.peerSystemWeight != null) ? Number(settings.peerSystemWeight) : 1;
  const teacherWeight = (settings.teacherWeight != null) ? Number(settings.teacherWeight) : 0;
  const sumW = peerWeight + teacherWeight;

  for (const sid of Object.keys(results)) {
    const r = results[sid];
    const tm = teacherMarks[sid];
    const teacherMarkVal = (tm && tm.mark != null && tm.mark !== "") ? Number(tm.mark) : null;
    r.teacherMark = teacherMarkVal;
    r.teacherComment = tm?.comment || "";

    if (teacherMarkVal == null || sumW === 0) {
      // No teacher mark or no weighting — fall back to peer-system mark
      r.totalMarks = r.peerSystemMark;
      r.weightingUsed = false;
    } else {
      r.totalMarks = (peerWeight * r.peerSystemMark + teacherWeight * teacherMarkVal) / sumW;
      r.weightingUsed = true;
    }
    r.totalMarks = Math.min(totalMax, round2(r.totalMarks));
  }

  return results;
}

// ============================================================
// Score the quality of a written reason (graded 0 → 1).
//   - empty / very short      → 0
//   - short phrase            → 0.5
//   - full sentence (length + punctuation OR word count) → 1
// ============================================================
export function scoreReason(text) {
  if (!text) return 0;
  const trimmed = String(text).trim();
  const len = trimmed.length;
  if (len < 15) return 0;

  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  const hasSentencePunct = /[.!?]/.test(trimmed);

  // Full credit: at least 40 chars AND (sentence punctuation OR ≥ 8 words)
  if (len >= 40 && (hasSentencePunct || wordCount >= 8)) return 1;

  // Partial credit: ≥ 15 chars but doesn't reach the sentence threshold
  return 0.5;
}

export function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }

// ============================================================
// CSV export
// ============================================================
export function downloadCSV(filename, rows) {
  const csv = rows.map(r => r.map(cell => {
    const s = String(cell ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

// ============================================================
// Generate short student access codes
// ============================================================
export function generateCode(length = 6) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no I, O, 0, 1
  let s = "";
  for (let i = 0; i < length; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

// ============================================================
// Render shared header
// ============================================================
export function renderHeader(title, subtitle, role) {
  const header = document.querySelector(".site-header .container");
  if (!header) return;
  const adminLabel = session.getAdminEmail() || "Admin";
  const right = role === "admin"
    ? `<span class="user-tag">${escapeHtml(adminLabel)}</span><button class="btn-logout" onclick="window.__logout()">Sign out</button>`
    : role === "student"
      ? `<span class="user-tag">${escapeHtml(session.getName())}</span><button class="btn-logout" onclick="window.__logout()">Sign out</button>`
      : "";
  header.innerHTML = `
    <a href="index.html" class="brand">
      <div class="brand-mark">P</div>
      <div>
        <div class="brand-name">Peer <em>Review</em></div>
      </div>
    </a>
    <div class="header-meta">${right}</div>
  `;
  window.__logout = () => { session.clear(); };
}
