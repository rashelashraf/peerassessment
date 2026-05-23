// ============================================================
// Student module: login, view assignments, submit evaluations
// ============================================================
import {
  db, collection, doc, getDoc, getDocs, updateDoc, query, where,
  serverTimestamp, session, $, $$, escapeHtml, flash, renderHeader,
  computeMarks
} from "./utils.js";

const root = $("#root");
const params = new URLSearchParams(location.search);
const wsParam = params.get("w");

// ---------- Boot ----------
(async function boot() {
  if (session.getRole() !== "student" || !session.getStudent()) {
    // If the workshop ID is in the URL, look up its login mode so the
    // login form can show the correct label ("Student ID" vs "Access code").
    let loginMode = null;
    if (wsParam) {
      try {
        const wsSnap = await getDoc(doc(db, "workshops", wsParam));
        if (wsSnap.exists()) loginMode = wsSnap.data().loginMode || "code";
      } catch (e) { /* ignore — we'll fall back to the generic label */ }
    }
    renderLogin(wsParam, loginMode);
  } else {
    renderHeader("Student", "", "student");
    await renderHome();
  }
})();

// ============================================================
// LOGIN
// ============================================================
function renderLogin(prefilledWs, loginMode) {
  document.querySelector(".site-header .container").innerHTML = `
    <a href="index.html" class="brand">
      <div class="brand-mark">P</div>
      <div><div class="brand-name">Peer <em>Review</em></div></div>
    </a>
    <div class="header-meta"><a href="index.html" class="btn-logout">← Back</a></div>
  `;

  // We need the workshop ID first to know which login mode to show.
  // If it isn't prefilled in the URL, we render a two-step form: ask for
  // workshop ID first, then re-render with the correct credential field.
  renderLoginForm(prefilledWs, loginMode);
}

// loginMode is either null (unknown — show generic "Access code / Student ID" label),
// "code" (PIN code mode), or "studentId" (student ID mode).
function renderLoginForm(prefilledWs, loginMode) {
  const isIdMode = loginMode === "studentId";
  const credLabel = isIdMode ? "Student ID" : "Access code";
  const credPlaceholder = isIdMode ? "e.g. 12345678" : "e.g. M3PQX7";
  const credStyle = isIdMode ? "" : "text-transform: uppercase; letter-spacing: 0.1em;";

  root.innerHTML = `
    <div style="max-width: 460px; margin: 4rem auto;">
      <div class="card">
        <span class="eyebrow">Student access</span>
        <h2 style="margin-top: 0.5rem; margin-bottom: 1.5rem;">Sign in</h2>
        ${prefilledWs ? "" : `
          <div class="field">
            <label for="ws-id">Workshop ID</label>
            <input type="text" id="ws-id" placeholder="Enter workshop ID" />
            <div class="hint">Provided by your instructor.</div>
          </div>
        `}
        <div class="field">
          <label for="code">${credLabel}</label>
          <input type="text" id="code" placeholder="${credPlaceholder}" autofocus style="${credStyle}" />
        </div>
        <button class="btn btn-primary btn-block" id="login-btn">Continue</button>
        <div id="login-err" class="mt-2"></div>
      </div>
    </div>
  `;
  $("#login-btn").addEventListener("click", () => attemptLogin(prefilledWs));
  $("#code").addEventListener("keydown", e => { if (e.key === "Enter") attemptLogin(prefilledWs); });
}

async function attemptLogin(prefilledWs) {
  const wsId = prefilledWs || $("#ws-id")?.value?.trim();
  const rawCred = $("#code").value.trim();
  if (!wsId || !rawCred) return flash("Please fill all fields.", "error");

  const errBox = $("#login-err");
  errBox.innerHTML = `<div class="text-mute"><span class="spinner"></span>&nbsp;&nbsp;Signing in…</div>`;

  try {
    const wsSnap = await getDoc(doc(db, "workshops", wsId));
    if (!wsSnap.exists()) {
      errBox.innerHTML = `<div class="alert alert-error">Workshop not found.</div>`;
      return;
    }
    // Default to "code" mode so existing workshops keep working unchanged.
    const loginMode = wsSnap.data().loginMode || "code";
    const studentsSnap = await getDocs(collection(db, "workshops", wsId, "students"));

    let match = null;
    if (loginMode === "studentId") {
      // Match by studentId — case-insensitive, trimmed.
      const cred = rawCred.toLowerCase();
      match = studentsSnap.docs.find(d => (d.data().studentId || "").toString().trim().toLowerCase() === cred);
      if (!match) {
        errBox.innerHTML = `<div class="alert alert-error">Invalid student ID.</div>`;
        return;
      }
    } else {
      // PIN code mode — match by access code, case-insensitive.
      const cred = rawCred.toUpperCase();
      match = studentsSnap.docs.find(d => (d.data().code || "").toUpperCase() === cred);
      if (!match) {
        errBox.innerHTML = `<div class="alert alert-error">Invalid access code.</div>`;
        return;
      }
    }
    session.setStudent(wsId, match.id, match.data().name);
    location.reload();
  } catch (err) {
    errBox.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
  }
}

// ============================================================
// HOME — assignments list
// ============================================================
async function renderHome() {
  root.innerHTML = `<div class="loading-page"><span class="spinner"></span>&nbsp;&nbsp;Loading your assignments…</div>`;

  const wsId = session.getWorkshop();
  const sId = session.getStudent();

  const [wsSnap, aSnap] = await Promise.all([
    getDoc(doc(db, "workshops", wsId)),
    getDocs(collection(db, "workshops", wsId, "assignments"))
  ]);
  if (!wsSnap.exists()) return flash("Workshop not found.", "error");
  const ws = { id: wsSnap.id, ...wsSnap.data() };
  const myAssignments = aSnap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .filter(a => a.evaluatorId === sId);

  if (ws.status === "setup") {
    root.innerHTML = `
      <div class="card empty">
        <div class="empty-mark">⏳</div>
        <h3 style="margin: 0.5rem 0;">Workshop not yet open</h3>
        <p>Your instructor hasn't opened ${escapeHtml(ws.title)} for evaluations yet. Please check back later.</p>
      </div>
    `;
    return;
  }

  const completed = myAssignments.filter(a => a.completed).length;
  const total = myAssignments.length;

  let resultsBlock = "";
  if (ws.status === "closed") {
    // show this student's mark
    const studentsSnap = await getDocs(collection(db, "workshops", wsId, "students"));
    const students = studentsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    const allAssignments = aSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    const allResults = computeMarks(ws, students, allAssignments);
    const me = allResults[sId];
    if (me) {
      // Comments received from peers (anonymous)
      const received = me.received.filter(a => a.completed);
      const commentsBlock = received.length === 0 ? "" : `
        <div class="card mb-3">
          <span class="eyebrow">Feedback you received</span>
          <h3 style="margin-top: 0.5rem; margin-bottom: 1rem;">From your peers (anonymous)</h3>
          ${received.map((ev, idx) => `
            <div style="border: 1px solid var(--line); background: var(--bg); padding: 1rem; border-radius: 4px; margin-bottom: 0.75rem;">
              <strong class="text-small text-mute text-mono">Reviewer #${idx + 1}</strong>
              ${(ev.scores || []).map(sc => {
                const cr = ws.rubric.find(c => c.id === sc.criterionId);
                const lv = cr?.levels?.[sc.levelIndex];
                return `
                  <div style="margin-top: 0.6rem; padding-top: 0.5rem; border-top: 1px solid var(--line-soft);">
                    <div class="flex justify-between items-center">
                      <strong>${escapeHtml(cr?.name || 'Criterion')}</strong>
                      <span class="badge badge-info">${lv ? escapeHtml(lv.label) : ''} · ${sc.points} pts</span>
                    </div>
                    ${sc.reason ? `<p class="text-small mt-1" style="color: var(--ink-soft); font-style: italic;">"${escapeHtml(sc.reason)}"</p>` : ""}
                  </div>
                `;
              }).join("")}
              ${ev.overallComment ? `
                <div style="margin-top: 0.6rem; padding-top: 0.5rem; border-top: 1px solid var(--line-soft);">
                  <strong class="text-small">Overall:</strong>
                  <p class="text-small mt-1" style="color: var(--ink-soft);">${escapeHtml(ev.overallComment)}</p>
                </div>
              ` : ""}
            </div>
          `).join("")}
        </div>
      `;

      // Teacher comment (if any)
      const teacherBlock = me.teacherComment ? `
        <div class="card mb-3" style="background: var(--accent-soft); border-color: var(--accent);">
          <span class="eyebrow" style="color: var(--accent);">Comment from your teacher</span>
          <p class="mt-1" style="color: var(--ink); font-size: 1rem; line-height: 1.6;">${escapeHtml(me.teacherComment)}</p>
        </div>
      ` : "";

      const pw = ws.settings.peerSystemWeight ?? 100;
      const tw = ws.settings.teacherWeight ?? 0;
      const sumW = pw + tw;
      const blendedNote = (me.weightingUsed && sumW > 0)
        ? `<p class="text-small text-mute mt-1">Final = ${Math.round(100 * pw / sumW)}% peer-system + ${Math.round(100 * tw / sumW)}% teacher.</p>`
        : `<p class="text-small text-mute mt-1">Computed from peer reviews only.</p>`;

      resultsBlock = `
        <div class="card-elevated mb-3">
          <div class="card-header no-border">
            <div>
              <span class="eyebrow">Your final mark</span>
              <h2 style="margin-top: 0.5rem;">${me.totalMarks.toFixed(2)} <span style="font-size: 1rem; color: var(--ink-mute); font-family: var(--sans);">/ ${ws.settings.totalMarks}</span></h2>
              ${blendedNote}
            </div>
            <div class="score-circle">${me.totalMarks.toFixed(1)}</div>
          </div>
          <div class="stat-grid" style="margin-bottom: 0;">
            <div class="stat">
              <div class="stat-label">Peer marks</div>
              <div class="stat-value">${me.peerMarks.toFixed(2)}</div>
              <div class="stat-sub">/ ${ws.settings.peerMarks}</div>
            </div>
            <div class="stat">
              <div class="stat-label">Eval marks</div>
              <div class="stat-value">${me.evalMarks.toFixed(2)}</div>
              <div class="stat-sub">/ ${ws.settings.submissionMarks}</div>
            </div>
            <div class="stat">
              <div class="stat-label">Peer-system total</div>
              <div class="stat-value">${me.peerSystemMark.toFixed(2)}</div>
              <div class="stat-sub">/ ${ws.settings.totalMarks}</div>
            </div>
            <div class="stat">
              <div class="stat-label">Teacher mark</div>
              <div class="stat-value">${me.teacherMark != null ? me.teacherMark.toFixed(2) : '—'}</div>
              <div class="stat-sub">${me.teacherMark != null ? `/ ${ws.settings.totalMarks}` : 'not recorded'}</div>
            </div>
            <div class="stat">
              <div class="stat-label">Submissions completed</div>
              <div class="stat-value">${Math.round(me.breakdown.completionRatio * 100)}%</div>
            </div>
            <div class="stat">
              <div class="stat-label">Reasons given</div>
              <div class="stat-value">${Math.round((me.breakdown.reasonRatio || 0) * 100)}%</div>
            </div>
          </div>
        </div>
        ${teacherBlock}
        ${commentsBlock}
      `;
    }
  }

  root.innerHTML = `
    <div class="section-header">
      <div>
        <span class="eyebrow">${escapeHtml(ws.title)}</span>
        <h1 style="margin-top: 0.4rem;">Hello, ${escapeHtml(session.getName())}.</h1>
        <p class="text-mute">${total > 0 ? `You have ${total} assignment${total === 1 ? '' : 's'} — ${completed} completed.` : "You have no assignments."}</p>
      </div>
    </div>

    ${resultsBlock}

    ${ws.status === "open" ? `
      <div class="alert alert-info">
        <strong>Workshop is open.</strong> Click an assignment below to evaluate that classmate's presentation.
      </div>
    ` : ws.status === "closed" ? `
      <div class="alert alert-info">
        This workshop is now closed. Submissions can no longer be edited.
      </div>
    ` : ""}

    <div id="assign-list">
      ${myAssignments.length === 0 ? `
        <div class="card empty">
          <div class="empty-mark">∅</div>
          <p>You have no assignments. Your instructor may not have generated them yet.</p>
        </div>
      ` : myAssignments.map(a => `
        <div class="assignment-card ${a.completed ? 'completed' : ''}">
          <div class="assignment-card-head">
            <div>
              <span class="eyebrow">Reviewing</span>
              <h3 style="margin-top: 0.4rem;">${escapeHtml(a.presenterName)}</h3>
            </div>
            ${a.completed ? '<span class="badge badge-success">Completed</span>' : '<span class="badge badge-warning">Pending</span>'}
          </div>
          <div class="flex justify-between items-center">
            <span class="text-small text-mute">${a.completed ? 'You may revise your evaluation while the workshop is open.' : 'Click to begin your evaluation.'}</span>
            <button class="btn ${a.completed ? 'btn-ghost' : 'btn-accent'} btn-sm" onclick="window.__openA('${a.id}')" ${ws.status !== 'open' ? 'disabled' : ''}>
              ${a.completed ? 'View / Edit' : 'Evaluate'}
            </button>
          </div>
        </div>
      `).join("")}
    </div>
  `;

  window.__openA = (id) => renderEvaluation(id, ws);
}

// ============================================================
// EVALUATION FORM
// ============================================================
async function renderEvaluation(assignmentId, ws) {
  root.innerHTML = `<div class="loading-page"><span class="spinner"></span>&nbsp;&nbsp;Loading evaluation form…</div>`;

  const aRef = doc(db, "workshops", ws.id, "assignments", assignmentId);
  const aSnap = await getDoc(aRef);
  if (!aSnap.exists()) return flash("Assignment not found.", "error");
  const assignment = { id: aSnap.id, ...aSnap.data() };

  // existing scores or fresh
  const existingScores = assignment.scores || [];
  const existingMap = Object.fromEntries(existingScores.map(s => [s.criterionId, s]));

  // Render
  root.innerHTML = `
    <div class="section-header">
      <div>
        <button class="btn-logout" onclick="window.__home()">← My assignments</button>
        <span class="eyebrow">Evaluating</span>
        <h1 style="margin-top: 0.4rem;">${escapeHtml(assignment.presenterName)}</h1>
        <p class="text-mute text-small">Pick the level that best matches each criterion. Reasons are required for full evaluation marks.</p>
      </div>
    </div>

    <form id="eval-form">
      ${ws.rubric.map((cr, i) => {
        const existing = existingMap[cr.id];
        return `
          <div class="eval-criterion">
            <div class="flex justify-between items-center mb-1">
              <h3>${escapeHtml(cr.name)}</h3>
              <span class="text-mono text-small text-mute">Criterion ${i + 1} of ${ws.rubric.length}</span>
            </div>
            <p class="criterion-desc">${escapeHtml(cr.description)}</p>
            <div class="level-options" data-cid="${cr.id}">
              ${cr.levels.map((lv, j) => `
                <label class="level-option ${existing?.levelIndex === j ? 'selected' : ''}" data-points="${lv.points}" data-idx="${j}">
                  <input type="radio" name="cr-${cr.id}" value="${j}" ${existing?.levelIndex === j ? 'checked' : ''} />
                  <div class="level-points">${lv.points}</div>
                  <div class="level-label">${escapeHtml(lv.label)}</div>
                  <div class="level-desc">${escapeHtml(lv.description)}</div>
                </label>
              `).join("")}
            </div>
            <div class="field" style="margin-top: 0.5rem; margin-bottom: 0;">
              <label>Reason for your rating</label>
              <textarea data-reason="${cr.id}" placeholder="Why did you give this rating? Write at least one full sentence explaining your reasoning.">${escapeHtml(existing?.reason || '')}</textarea>
              <div class="hint">A full sentence (≥ 40 chars with proper punctuation, or ≥ 8 words) earns full reasoning credit. Short phrases earn partial credit.</div>
            </div>
          </div>
        `;
      }).join("")}

      <div class="card">
        <div class="field">
          <label>Overall comment (optional)</label>
          <textarea id="overall" placeholder="Anything else you'd like to say about this presentation...">${escapeHtml(assignment.overallComment || '')}</textarea>
        </div>
      </div>

      <div class="flex gap-1 justify-between mt-2 mb-3">
        <button type="button" class="btn btn-ghost" onclick="window.__home()">Cancel</button>
        <button type="submit" class="btn btn-accent">${assignment.completed ? 'Update evaluation' : 'Submit evaluation'}</button>
      </div>
    </form>
  `;
  window.__home = () => renderHome();

  // wire up level option clicks
  $$(".level-option").forEach(opt => {
    opt.addEventListener("click", (e) => {
      // find siblings and unselect
      const group = opt.closest(".level-options");
      $$(".level-option", group).forEach(o => o.classList.remove("selected"));
      opt.classList.add("selected");
      // ensure radio is checked
      const radio = opt.querySelector("input[type=radio]");
      if (radio) radio.checked = true;
    });
  });

  $("#eval-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const scores = [];
    let missing = false;
    for (const cr of ws.rubric) {
      const group = document.querySelector(`.level-options[data-cid="${cr.id}"]`);
      const selected = group.querySelector(".level-option.selected");
      if (!selected) { missing = true; break; }
      const idx = Number(selected.dataset.idx);
      const points = Number(selected.dataset.points);
      const reason = (document.querySelector(`textarea[data-reason="${cr.id}"]`)?.value || "").trim();
      scores.push({ criterionId: cr.id, levelIndex: idx, points, reason });
    }
    if (missing) return flash("Please pick a level for every criterion.", "error");

    const overallComment = $("#overall").value.trim();
    await updateDoc(aRef, {
      scores,
      overallComment,
      completed: true,
      submittedAt: serverTimestamp()
    });
    flash("Evaluation submitted. Thank you.", "success");
    setTimeout(() => renderHome(), 800);
  });
}
