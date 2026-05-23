// ============================================================
// Admin module: workshops, rubrics, students, assignments, results
// ============================================================
import {
  db, auth, collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc,
  query, orderBy, serverTimestamp, writeBatch,
  signInWithEmailAndPassword, waitForAuthReady,
  session, $, $$, escapeHtml, flash, generateAssignments,
  computeMarks, downloadCSV, generateCode, renderHeader, round2
} from "./utils.js";

const root = $("#root");

// ---------- Boot ----------
(async function boot() {
  // Wait for Firebase to restore any prior auth session before deciding
  // what to render — otherwise a page refresh would briefly bounce the
  // admin back to the login screen even when they're still authenticated.
  const user = await waitForAuthReady();
  if (!user) {
    renderLogin();
  } else {
    renderHeader("Administration", "", "admin");
    await renderDashboard();
  }
})();

// ============================================================
// LOGIN
// ============================================================
function renderLogin() {
  document.querySelector(".site-header .container").innerHTML = `
    <a href="index.html" class="brand">
      <div class="brand-mark">P</div>
      <div><div class="brand-name">Peer <em>Review</em></div></div>
    </a>
    <div class="header-meta"><a href="index.html" class="btn-logout">← Back</a></div>
  `;

  root.innerHTML = `
    <div style="max-width: 420px; margin: 4rem auto;">
      <div class="card">
        <span class="eyebrow">Restricted</span>
        <h2 style="margin-top: 0.5rem; margin-bottom: 1.5rem;">Sign in as administrator</h2>
        <div class="field">
          <label for="admin-email">Email</label>
          <input type="email" id="admin-email" placeholder="you@example.com" autocomplete="username" autofocus />
        </div>
        <div class="field">
          <label for="admin-pw">Password</label>
          <input type="password" id="admin-pw" placeholder="Enter password" autocomplete="current-password" />
          <div class="hint">Admins are created in the Firebase console (Authentication → Users).</div>
        </div>
        <button class="btn btn-primary btn-block" id="login-btn">Sign in</button>
        <div id="login-err" style="margin-top: 1rem;"></div>
      </div>
    </div>
  `;
  $("#login-btn").addEventListener("click", attemptLogin);
  $("#admin-pw").addEventListener("keydown", e => { if (e.key === "Enter") attemptLogin(); });
  $("#admin-email").addEventListener("keydown", e => { if (e.key === "Enter") $("#admin-pw").focus(); });
}

async function attemptLogin() {
  const email = $("#admin-email").value.trim();
  const pw = $("#admin-pw").value;
  const errBox = $("#login-err");
  if (!email || !pw) {
    errBox.innerHTML = `<div class="alert alert-error">Please enter both email and password.</div>`;
    return;
  }
  errBox.innerHTML = `<div class="text-mute"><span class="spinner"></span>&nbsp;&nbsp;Signing in…</div>`;
  try {
    await signInWithEmailAndPassword(auth, email, pw);
    // onAuthStateChanged in utils.js will mirror the role into sessionStorage;
    // reload to re-run boot() and render the dashboard.
    location.reload();
  } catch (err) {
    // Firebase auth errors carry a `code` field — map common ones to friendlier text.
    const msg = friendlyAuthError(err);
    errBox.innerHTML = `<div class="alert alert-error">${escapeHtml(msg)}</div>`;
  }
}

function friendlyAuthError(err) {
  const code = err?.code || "";
  switch (code) {
    case "auth/invalid-email":       return "That doesn't look like a valid email address.";
    case "auth/user-disabled":       return "This admin account has been disabled.";
    case "auth/user-not-found":      return "No admin account exists for that email.";
    case "auth/wrong-password":      return "Incorrect password.";
    case "auth/invalid-credential":  return "Incorrect email or password.";
    case "auth/too-many-requests":   return "Too many failed attempts — please try again later.";
    case "auth/network-request-failed": return "Network error — check your connection and try again.";
    default: return err?.message || "Sign-in failed. Please try again.";
  }
}

// ============================================================
// MAIN DASHBOARD — list of workshops
// ============================================================
async function renderDashboard() {
  root.innerHTML = `<div class="loading-page"><span class="spinner"></span>&nbsp;&nbsp;Loading workshops…</div>`;
  const wsCol = collection(db, "workshops");
  const snap = await getDocs(query(wsCol, orderBy("createdAt", "desc")));
  const workshops = snap.docs.map(d => ({ id: d.id, ...d.data() }));

  root.innerHTML = `
    <div class="section-header">
      <div>
        <span class="eyebrow">Administration</span>
        <h1 style="margin-top: 0.4rem;">Workshops</h1>
      </div>
      <button class="btn btn-accent" id="new-workshop">+ New Workshop</button>
    </div>

    <div id="ws-list"></div>
  `;
  $("#new-workshop").addEventListener("click", openNewWorkshop);

  const list = $("#ws-list");
  if (workshops.length === 0) {
    list.innerHTML = `
      <div class="card empty">
        <div class="empty-mark">∅</div>
        <p>No workshops yet. Create your first one to get started.</p>
      </div>
    `;
    return;
  }

  list.innerHTML = workshops.map(w => {
    const status = w.status || "setup";
    const statusBadge = {
      setup: '<span class="badge badge-warning">Setup</span>',
      open: '<span class="badge badge-success">Open</span>',
      closed: '<span class="badge">Closed</span>'
    }[status];
    return `
      <div class="card" style="margin-bottom: 1rem;">
        <div class="card-header no-border" style="margin-bottom: 0.75rem; padding-bottom: 0;">
          <div>
            <div class="flex items-center gap-2 mb-1">
              <h3 style="margin: 0;">${escapeHtml(w.title)}</h3>
              ${statusBadge}
            </div>
            <p class="text-mute text-small">${escapeHtml(w.description || "")}</p>
          </div>
          <div class="flex gap-1">
            <button class="btn btn-ghost btn-sm" onclick="window.__openWs('${w.id}')">Manage</button>
            <button class="btn btn-danger btn-sm" onclick="window.__delWs('${w.id}', '${escapeHtml(w.title)}')">Delete</button>
          </div>
        </div>
      </div>
    `;
  }).join("");

  window.__openWs = (id) => renderWorkshop(id);
  window.__delWs = async (id, title) => {
    if (!confirm(`Delete workshop "${title}" and all its data? This cannot be undone.`)) return;
    // delete subcollections first
    await deleteWorkshopCascade(id);
    await renderDashboard();
    flash("Workshop deleted.", "success");
  };
}

async function deleteWorkshopCascade(workshopId) {
  const subs = ["students", "assignments"];
  const batch = writeBatch(db);
  for (const sub of subs) {
    const snap = await getDocs(collection(db, "workshops", workshopId, sub));
    snap.docs.forEach(d => batch.delete(d.ref));
  }
  batch.delete(doc(db, "workshops", workshopId));
  await batch.commit();
}

// ============================================================
// NEW WORKSHOP DIALOG
// ============================================================
function openNewWorkshop() {
  root.innerHTML = `
    <div class="section-header">
      <div>
        <span class="eyebrow">Administration</span>
        <h1 style="margin-top: 0.4rem;">New Workshop</h1>
      </div>
      <button class="btn btn-ghost" onclick="window.__back()">← Back</button>
    </div>

    <div class="card">
      <h3 style="margin-bottom: 1.25rem;">Basic information</h3>
      <div class="field">
        <label>Title</label>
        <input type="text" id="ws-title" placeholder="e.g. Final Presentations — Spring 2026" />
      </div>
      <div class="field">
        <label>Description (optional)</label>
        <textarea id="ws-desc" placeholder="Brief description of the workshop..."></textarea>
      </div>

      <hr class="divider" />

      <h3 style="margin-bottom: 1.25rem;">Marking scheme</h3>
      <div class="field-row">
        <div class="field">
          <label>Total marks</label>
          <input type="number" id="ws-total" value="10" min="1" />
          <div class="hint">Maximum mark a student can earn.</div>
        </div>
        <div class="field">
          <label>Peer marks share</label>
          <input type="number" id="ws-peer" value="7" min="0" step="0.5" />
          <div class="hint">Max marks from the average of peer ratings received.</div>
        </div>
        <div class="field">
          <label>Evaluation marks share</label>
          <input type="number" id="ws-eval" value="3" min="0" step="0.5" />
          <div class="hint">Max marks for quality of evaluations submitted.</div>
        </div>
        <div class="field">
          <label>Reviewers per student</label>
          <input type="number" id="ws-k" value="3" min="1" />
          <div class="hint">How many peers each student evaluates.</div>
        </div>
      </div>

      <hr class="divider" />

      <h3 style="margin-bottom: 0.5rem;">Final-mark weighting</h3>
      <p class="text-mute text-small mb-2">The peer-system mark can be blended with your own teacher mark. Both weights default to a 20 / 80 split — change as needed. Set teacher weight to 0 if you only want peer-system marks.</p>
      <div class="field-row">
        <div class="field">
          <label>Peer-system weight (%)</label>
          <input type="number" id="ws-pw" value="20" min="0" max="100" />
          <div class="hint">Weight of marks computed by this app.</div>
        </div>
        <div class="field">
          <label>Teacher weight (%)</label>
          <input type="number" id="ws-tw" value="80" min="0" max="100" />
          <div class="hint">Weight of your manually-entered marks.</div>
        </div>
      </div>

      <button class="btn btn-accent btn-block mt-2" id="create-ws">Create workshop</button>
    </div>
  `;
  window.__back = () => renderDashboard();
  $("#create-ws").addEventListener("click", createWorkshop);
}

async function createWorkshop() {
  const title = $("#ws-title").value.trim();
  if (!title) return flash("Please enter a title.", "error");
  const total = Number($("#ws-total").value);
  const peer = Number($("#ws-peer").value);
  const eval_ = Number($("#ws-eval").value);
  if (peer + eval_ > total) {
    return flash("Peer + evaluation shares cannot exceed total marks.", "error");
  }
  const pw = Number($("#ws-pw").value);
  const tw = Number($("#ws-tw").value);
  if (pw + tw <= 0) return flash("Weights cannot both be zero.", "error");

  const data = {
    title,
    description: $("#ws-desc").value.trim(),
    status: "setup",
    loginMode: "code",
    createdAt: serverTimestamp(),
    teacherMarks: {},
    settings: {
      totalMarks: total,
      peerMarks: peer,
      submissionMarks: eval_,
      evaluatorsPerStudent: Number($("#ws-k").value),
      peerSystemWeight: pw,
      teacherWeight: tw
    },
    rubric: [
      {
        id: "c1",
        name: "Content",
        description: "Quality and depth of the material presented.",
        levels: [
          { label: "Excellent", points: 3, description: "Thorough, accurate, insightful." },
          { label: "Adequate", points: 2, description: "Mostly clear and correct." },
          { label: "Weak", points: 1, description: "Superficial or inaccurate." }
        ]
      },
      {
        id: "c2",
        name: "Delivery",
        description: "Clarity, pacing, and engagement of the speaker.",
        levels: [
          { label: "Excellent", points: 3, description: "Confident, engaging, well-paced." },
          { label: "Adequate", points: 2, description: "Generally clear." },
          { label: "Weak", points: 1, description: "Hard to follow." }
        ]
      },
      {
        id: "c3",
        name: "Visuals",
        description: "Quality and effectiveness of visual aids.",
        levels: [
          { label: "Excellent", points: 3, description: "Clear, well-designed, supports message." },
          { label: "Adequate", points: 2, description: "Functional." },
          { label: "Weak", points: 1, description: "Cluttered or absent." }
        ]
      }
    ]
  };

  const docRef = await addDoc(collection(db, "workshops"), data);
  flash("Workshop created.", "success");
  renderWorkshop(docRef.id);
}

// ============================================================
// SINGLE WORKSHOP MANAGEMENT (tabs)
// ============================================================
async function renderWorkshop(id) {
  root.innerHTML = `<div class="loading-page"><span class="spinner"></span>&nbsp;&nbsp;Loading…</div>`;
  const ws = await loadWorkshop(id);
  if (!ws) return flash("Workshop not found.", "error");

  root.innerHTML = `
    <div class="section-header">
      <div>
        <button class="btn-logout" onclick="window.__back()">← All workshops</button>
        <h1 style="margin-top: 0.4rem;">${escapeHtml(ws.title)}</h1>
        <p class="text-mute text-small">${escapeHtml(ws.description || "")}</p>
      </div>
      <div class="flex gap-1">
        <span class="badge badge-${ws.status === 'open' ? 'success' : ws.status === 'closed' ? 'info' : 'warning'}">${ws.status || 'setup'}</span>
      </div>
    </div>

    <div class="tabs" id="tabs">
      <button class="tab active" data-tab="overview">Overview</button>
      <button class="tab" data-tab="rubric">Rubric</button>
      <button class="tab" data-tab="students">Students</button>
      <button class="tab" data-tab="assignments">Assignments</button>
      <button class="tab" data-tab="teacher">Teacher Marks</button>
      <button class="tab" data-tab="results">Results</button>
      <button class="tab" data-tab="settings">Settings</button>
    </div>

    <div id="tab-overview" class="tab-content active"></div>
    <div id="tab-rubric" class="tab-content"></div>
    <div id="tab-students" class="tab-content"></div>
    <div id="tab-assignments" class="tab-content"></div>
    <div id="tab-teacher" class="tab-content"></div>
    <div id="tab-results" class="tab-content"></div>
    <div id="tab-settings" class="tab-content"></div>
  `;
  window.__back = () => renderDashboard();

  $$(".tab").forEach(t => t.addEventListener("click", () => {
    $$(".tab").forEach(x => x.classList.remove("active"));
    $$(".tab-content").forEach(x => x.classList.remove("active"));
    t.classList.add("active");
    $(`#tab-${t.dataset.tab}`).classList.add("active");
  }));

  await renderOverviewTab(ws);
  renderRubricTab(ws);
  await renderStudentsTab(ws);
  await renderAssignmentsTab(ws);
  await renderTeacherMarksTab(ws);
  await renderResultsTab(ws);
  renderSettingsTab(ws);
}

async function loadWorkshop(id) {
  const snap = await getDoc(doc(db, "workshops", id));
  if (!snap.exists()) return null;
  return { id: snap.id, ...snap.data() };
}

// ----- Overview tab -----
async function renderOverviewTab(ws) {
  const studentsSnap = await getDocs(collection(db, "workshops", ws.id, "students"));
  const assignmentsSnap = await getDocs(collection(db, "workshops", ws.id, "assignments"));
  const completed = assignmentsSnap.docs.filter(d => d.data().completed).length;
  const total = assignmentsSnap.docs.length;

  const linkBase = location.origin + location.pathname.replace(/admin\.html$/, "");
  const studentLink = `${linkBase}student.html?w=${ws.id}`;

  $("#tab-overview").innerHTML = `
    <div class="stat-grid">
      <div class="stat">
        <div class="stat-label">Students</div>
        <div class="stat-value">${studentsSnap.size}</div>
      </div>
      <div class="stat">
        <div class="stat-label">Assignments</div>
        <div class="stat-value">${total}</div>
      </div>
      <div class="stat">
        <div class="stat-label">Completed</div>
        <div class="stat-value">${completed}</div>
        <div class="stat-sub">${total ? Math.round(100 * completed / total) : 0}% submitted</div>
      </div>
      <div class="stat">
        <div class="stat-label">Status</div>
        <div class="stat-value" style="font-size: 1.5rem; text-transform: capitalize;">${ws.status || 'setup'}</div>
      </div>
    </div>

    <div class="card">
      <span class="eyebrow">Student access link</span>
      <h3 style="margin-top: 0.5rem; margin-bottom: 0.75rem;">Share this with your class</h3>
      <p class="text-mute text-small mb-2">${(ws.loginMode || 'code') === 'studentId'
        ? 'Students sign in using their <strong>Student ID</strong> — no need to send individual codes.'
        : 'Each student also needs their personal <strong>access code</strong> (see <strong>Students</strong> tab).'}</p>
      <div class="flex gap-1">
        <input type="text" value="${escapeHtml(studentLink)}" readonly id="share-link" />
        <button class="btn btn-ghost" onclick="navigator.clipboard.writeText(document.getElementById('share-link').value); this.textContent='Copied'">Copy</button>
      </div>
    </div>

    <div class="card">
      <span class="eyebrow">Workflow</span>
      <h3 style="margin-top: 0.5rem; margin-bottom: 1rem;">Steps to run a workshop</h3>
      <ol style="padding-left: 1.25rem; line-height: 2;">
        <li>Configure your <strong>rubric</strong> — criteria and rating levels.</li>
        <li>Pick the <strong>login mode</strong> in Settings — access code (PIN) or Student ID.</li>
        <li>Add <strong>students</strong> (include Student IDs if using ID login).</li>
        <li>Generate <strong>assignments</strong> (random pairing).</li>
        <li>Set status to <strong>Open</strong> in Settings — students can now submit evaluations.</li>
        <li>Once submissions are in, set status to <strong>Closed</strong> and view <strong>Results</strong>.</li>
      </ol>
    </div>
  `;
}

// ----- Rubric tab -----
function renderRubricTab(ws) {
  const c = $("#tab-rubric");
  const rubric = ws.rubric || [];

  function rerender() {
    c.innerHTML = `
      <div class="section-header">
        <div>
          <h2 style="margin-bottom: 0.25rem;">Evaluation rubric</h2>
          <p class="text-mute text-small">Each criterion has multiple levels with points. Students pick one level per criterion.</p>
        </div>
        <button class="btn btn-accent" id="add-criterion">+ Add criterion</button>
      </div>
      <div id="criteria-list"></div>
      <button class="btn btn-primary mt-2" id="save-rubric">Save rubric</button>
    `;
    const list = $("#criteria-list");
    rubric.forEach((cr, i) => {
      const node = document.createElement("div");
      node.className = "criterion-card";
      node.innerHTML = `
        <span class="criterion-num">Criterion ${i + 1}</span>
        <div class="field-row">
          <div class="field">
            <label>Name</label>
            <input type="text" data-i="${i}" data-k="name" value="${escapeHtml(cr.name)}" />
          </div>
          <div class="field">
            <label>Description</label>
            <input type="text" data-i="${i}" data-k="description" value="${escapeHtml(cr.description)}" />
          </div>
        </div>
        <div class="flex justify-between items-center mb-1">
          <strong class="text-small">Levels</strong>
          <div class="flex gap-1">
            <button class="btn btn-ghost btn-sm" onclick="window.__addLvl(${i})">+ Add level</button>
            <button class="btn btn-danger btn-sm" onclick="window.__delCr(${i})">Remove criterion</button>
          </div>
        </div>
        <div class="levels-grid">
          ${cr.levels.map((lv, j) => `
            <div class="level-input">
              <label>Level ${j + 1}</label>
              <input type="text" placeholder="Label" data-i="${i}" data-j="${j}" data-k="label" value="${escapeHtml(lv.label)}" />
              <input type="number" placeholder="Points" step="0.5" data-i="${i}" data-j="${j}" data-k="points" value="${lv.points}" />
              <input type="text" placeholder="Description" data-i="${i}" data-j="${j}" data-k="description" value="${escapeHtml(lv.description)}" />
              <button class="btn btn-danger btn-sm" style="width: 100%; margin-top: 0.4rem;" onclick="window.__delLvl(${i},${j})">Delete</button>
            </div>
          `).join("")}
        </div>
      `;
      list.appendChild(node);
    });

    // bind inputs
    $$("input[data-i]", c).forEach(inp => {
      inp.addEventListener("input", () => {
        const i = +inp.dataset.i, j = inp.dataset.j != null ? +inp.dataset.j : null, k = inp.dataset.k;
        if (j == null) rubric[i][k] = inp.value;
        else rubric[i].levels[j][k] = k === "points" ? Number(inp.value) : inp.value;
      });
    });

    $("#add-criterion").addEventListener("click", () => {
      rubric.push({
        id: "c" + Date.now(),
        name: "New criterion",
        description: "",
        levels: [
          { label: "Excellent", points: 3, description: "" },
          { label: "Good", points: 2, description: "" },
          { label: "Weak", points: 1, description: "" }
        ]
      });
      rerender();
    });

    $("#save-rubric").addEventListener("click", async () => {
      // ensure each criterion has an id
      rubric.forEach(cr => { if (!cr.id) cr.id = "c" + Math.random().toString(36).slice(2, 8); });
      await updateDoc(doc(db, "workshops", ws.id), { rubric });
      ws.rubric = rubric;
      flash("Rubric saved.", "success");
    });

    window.__addLvl = (i) => {
      rubric[i].levels.push({ label: "New level", points: 0, description: "" });
      rerender();
    };
    window.__delLvl = (i, j) => {
      if (rubric[i].levels.length <= 2) return flash("A criterion needs at least 2 levels.", "error");
      rubric[i].levels.splice(j, 1);
      rerender();
    };
    window.__delCr = (i) => {
      if (!confirm("Remove this criterion?")) return;
      rubric.splice(i, 1);
      rerender();
    };
  }
  rerender();
}

// ----- Students tab -----
async function renderStudentsTab(ws) {
  const c = $("#tab-students");
  c.innerHTML = `<div class="loading-page"><span class="spinner"></span></div>`;
  const snap = await getDocs(collection(db, "workshops", ws.id, "students"));
  const students = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  const loginMode = ws.loginMode || "code";
  const idMode = loginMode === "studentId";

  c.innerHTML = `
    <div class="section-header">
      <div>
        <h2 style="margin-bottom: 0.25rem;">Students</h2>
        <p class="text-mute text-small">
          Login mode: <strong>${idMode ? 'Student ID' : 'Access code (PIN)'}</strong>.
          ${idMode
            ? 'Students sign in with their Student ID.'
            : 'Students sign in with their generated access code.'}
          You can change this in <em>Settings</em>.
        </p>
      </div>
      <div class="flex gap-1">
        <button class="btn btn-ghost" id="bulk-add">+ Bulk add</button>
        <button class="btn btn-accent" id="add-student">+ Add student</button>
        <button class="btn btn-ghost" id="export-codes">Export ${idMode ? 'IDs' : 'codes'}</button>
      </div>
    </div>

    ${students.length === 0 ? `
      <div class="card empty">
        <div class="empty-mark">∅</div>
        <p>No students yet. Add students to enable assignment generation.</p>
      </div>
    ` : `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Presentation title <span class="text-mute text-small" style="font-weight: normal;">(optional)</span></th>
              <th>Student ID</th>
              <th>Access code</th>
              <th></th>
            </tr>
          </thead>
          <tbody id="students-tbody">
            ${students.map(s => {
              const sidCell = s.studentId
                ? `<code class="text-mono">${escapeHtml(s.studentId)}</code>`
                : `<span class="text-mute text-small">—</span>`;
              const codeCell = `<code class="text-mono">${escapeHtml(s.code || '')}</code>`;
              // Highlight the field that's currently used for login.
              const sidStyle = idMode ? 'style="background: var(--accent-soft);"' : '';
              const codeStyle = !idMode ? 'style="background: var(--accent-soft);"' : '';
              return `
                <tr>
                  <td><strong>${escapeHtml(s.name)}</strong></td>
                  <td>${escapeHtml(s.presentationTitle || '—')}</td>
                  <td ${sidStyle}>${sidCell}</td>
                  <td ${codeStyle}>${codeCell}</td>
                  <td style="text-align: right;">
                    <button class="btn btn-ghost btn-sm" onclick="window.__editSt('${s.id}')">Edit</button>
                    <button class="btn btn-danger btn-sm" onclick="window.__delSt('${s.id}','${escapeHtml(s.name)}')">Delete</button>
                  </td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `}
  `;

  $("#add-student").addEventListener("click", () => promptStudent(ws, null));
  $("#bulk-add").addEventListener("click", () => promptBulkStudents(ws));
  $("#export-codes").addEventListener("click", () => {
    const rows = [["Name", "Presentation title", "Student ID", "Access code"]];
    students.forEach(s => rows.push([s.name, s.presentationTitle || "", s.studentId || "", s.code]));
    downloadCSV(`${ws.title}-codes.csv`, rows);
  });

  window.__editSt = (id) => {
    const s = students.find(x => x.id === id);
    promptStudent(ws, s);
  };
  window.__delSt = async (id, name) => {
    if (!confirm(`Delete student ${name}?`)) return;
    await deleteDoc(doc(db, "workshops", ws.id, "students", id));
    flash("Student removed.", "success");
    renderStudentsTab(ws);
  };
}

function promptStudent(ws, existing) {
  const isNew = !existing;
  const overlay = document.createElement("div");
  overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.4);z-index:100;display:grid;place-items:center;padding:1rem;";
  overlay.innerHTML = `
    <div class="card-elevated" style="max-width: 500px; width: 100%;">
      <h3 style="margin-bottom: 1.25rem;">${isNew ? 'Add' : 'Edit'} student</h3>
      <div class="field">
        <label>Name *</label>
        <input type="text" id="st-name" value="${escapeHtml(existing?.name || '')}" />
      </div>
      <div class="field">
        <label>Presentation title (optional)</label>
        <input type="text" id="st-title" value="${escapeHtml(existing?.presentationTitle || '')}" />
      </div>
      <div class="field">
        <label>Student ID (optional)</label>
        <input type="text" id="st-sid" value="${escapeHtml(existing?.studentId || '')}" />
        <div class="hint">Used to sign in when the workshop's login mode is set to <em>Student ID</em>.</div>
      </div>
      <div class="field">
        <label>Access code</label>
        <input type="text" id="st-code" value="${escapeHtml(existing?.code || generateCode())}" />
        <div class="hint">Used to sign in when the workshop's login mode is set to <em>Access code</em>.</div>
      </div>
      <div class="flex gap-1 justify-between mt-2">
        <button class="btn btn-ghost" id="cancel">Cancel</button>
        <button class="btn btn-accent" id="save">${isNew ? 'Add' : 'Save'}</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.querySelector("#cancel").onclick = () => overlay.remove();
  overlay.querySelector("#save").onclick = async () => {
    const name = overlay.querySelector("#st-name").value.trim();
    const code = overlay.querySelector("#st-code").value.trim().toUpperCase();
    const title = overlay.querySelector("#st-title").value.trim();
    const studentId = overlay.querySelector("#st-sid").value.trim();
    if (!name || !code) return flash("Name and code required.", "error");

    const data = { name, code, presentationTitle: title, studentId };
    if (isNew) {
      await addDoc(collection(db, "workshops", ws.id, "students"), data);
    } else {
      await updateDoc(doc(db, "workshops", ws.id, "students", existing.id), data);
    }
    overlay.remove();
    flash(isNew ? "Student added." : "Student updated.", "success");
    renderStudentsTab(ws);
  };
}

function promptBulkStudents(ws) {
  const idMode = (ws.loginMode || "code") === "studentId";
  const overlay = document.createElement("div");
  overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.4);z-index:100;display:grid;place-items:center;padding:1rem;";
  overlay.innerHTML = `
    <div class="card-elevated" style="max-width: 600px; width: 100%;">
      <h3 style="margin-bottom: 1rem;">Bulk add students</h3>
      <p class="text-mute text-small mb-2">
        Paste one student per line. Comma-separated. The presentation title is
        always optional — leave it off if you don't have titles yet for this unit.
        Accepted formats:
      </p>
      <ul class="text-small text-mute" style="margin: 0 0 0.75rem 1.25rem;">
        <li><code>Name</code></li>
        <li><code>Name, Presentation title</code></li>
        <li><code>Student ID, Name</code></li>
        <li><code>Student ID, Name, Presentation title</code></li>
      </ul>
      <p class="text-small text-mute mb-2">
        ${idMode
          ? 'This workshop uses <strong>Student ID</strong> login — include the ID as the first column. An access code will still be generated automatically as a fallback.'
          : 'This workshop uses <strong>Access code</strong> login — codes are generated automatically. You can still include Student IDs (first column) for future use.'}
      </p>
      <textarea id="bulk-text" rows="8" placeholder="${idMode
        ? '12345678, Alice Chen, The Photonic Internet&#10;12345679, Bob Lee, Quantum Tunnelling&#10;12345680, Cara Patel'
        : 'Alice Chen, The Photonic Internet&#10;Bob Lee, Quantum Tunnelling&#10;Cara Patel&#10;&#10;or with IDs:&#10;12345678, Alice Chen, The Photonic Internet'}"></textarea>
      <div class="flex gap-1 justify-between mt-2">
        <button class="btn btn-ghost" id="cancel">Cancel</button>
        <button class="btn btn-accent" id="save">Add all</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.querySelector("#cancel").onclick = () => overlay.remove();
  overlay.querySelector("#save").onclick = async () => {
    const lines = overlay.querySelector("#bulk-text").value.split("\n").map(s => s.trim()).filter(Boolean);
    if (lines.length === 0) return flash("Nothing to add.", "error");
    const batch = writeBatch(db);
    let skipped = 0;
    for (const line of lines) {
      const parts = line.split(",").map(p => p.trim()).filter((_, i, arr) => true);
      // Parse: detect whether the first column is a Student ID or a Name.
      // Heuristic: if the first column is mostly digits / has no spaces and
      // there is at least one more column, treat it as a Student ID.
      let studentId = "";
      let name = "";
      let presentationTitle = "";
      const firstLooksLikeId = parts.length >= 2 && /^[A-Za-z0-9_-]+$/.test(parts[0]) && !/\s/.test(parts[0]);
      if (firstLooksLikeId) {
        studentId = parts[0];
        name = parts[1] || "";
        presentationTitle = parts.slice(2).join(",").trim();
      } else {
        name = parts[0] || "";
        presentationTitle = parts.slice(1).join(",").trim();
      }
      if (!name) { skipped++; continue; }
      const docRef = doc(collection(db, "workshops", ws.id, "students"));
      batch.set(docRef, {
        name,
        presentationTitle,
        studentId,
        code: generateCode()
      });
    }
    await batch.commit();
    overlay.remove();
    const added = lines.length - skipped;
    flash(`${added} student${added === 1 ? '' : 's'} added${skipped ? `, ${skipped} skipped (no name)` : ''}.`, "success");
    renderStudentsTab(ws);
  };
}

// ----- Assignments tab -----
async function renderAssignmentsTab(ws) {
  const c = $("#tab-assignments");
  c.innerHTML = `<div class="loading-page"><span class="spinner"></span></div>`;
  const studentsSnap = await getDocs(collection(db, "workshops", ws.id, "students"));
  const students = studentsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const aSnap = await getDocs(collection(db, "workshops", ws.id, "assignments"));
  const assignments = aSnap.docs.map(d => ({ id: d.id, ...d.data() }));

  c.innerHTML = `
    <div class="section-header">
      <div>
        <h2 style="margin-bottom: 0.25rem;">Assignments</h2>
        <p class="text-mute text-small">Each student is assigned ${ws.settings.evaluatorsPerStudent} peers to evaluate.</p>
      </div>
      <div class="flex gap-1">
        ${assignments.length > 0
          ? `<button class="btn btn-danger" id="clear-assign">Clear all</button>`
          : ""}
        <button class="btn btn-accent" id="gen-assign">${assignments.length > 0 ? 'Regenerate' : 'Generate'} assignments</button>
      </div>
    </div>

    ${assignments.length === 0 ? `
      <div class="card empty">
        <div class="empty-mark">∅</div>
        <p>No assignments yet. Add ${ws.settings.evaluatorsPerStudent + 1}+ students, then click <em>Generate</em>.</p>
      </div>
    ` : `
      <div class="card">
        <h4 class="mb-2">Per-student assignment matrix</h4>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Evaluator</th><th>Reviews</th><th>Status</th></tr></thead>
            <tbody>
              ${students.map(s => {
                const given = assignments.filter(a => a.evaluatorId === s.id);
                const done = given.filter(a => a.completed).length;
                const presenters = given.map(a => a.presenterName).join(", ");
                return `
                  <tr>
                    <td><strong>${escapeHtml(s.name)}</strong></td>
                    <td class="text-small text-mute">${escapeHtml(presenters || '—')}</td>
                    <td>
                      ${given.length === 0 ? '<span class="badge">No assignments</span>' :
                        done === given.length ? `<span class="badge badge-success">${done}/${given.length} complete</span>` :
                        `<span class="badge badge-warning">${done}/${given.length} done</span>`}
                    </td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `}
  `;

  $("#gen-assign")?.addEventListener("click", async () => {
    const k = ws.settings.evaluatorsPerStudent;
    if (students.length < k + 1) return flash(`Need at least ${k + 1} students.`, "error");
    if (assignments.length > 0 && !confirm("This will overwrite existing assignments. Continue?")) return;

    try {
      const generated = generateAssignments(students, k);
      const batch = writeBatch(db);
      // delete old
      assignments.forEach(a => batch.delete(doc(db, "workshops", ws.id, "assignments", a.id)));
      // add new
      generated.forEach(a => {
        const ref = doc(collection(db, "workshops", ws.id, "assignments"));
        batch.set(ref, a);
      });
      await batch.commit();
      flash(`${generated.length} assignments generated.`, "success");
      renderAssignmentsTab(ws);
    } catch (err) {
      flash(err.message, "error");
    }
  });

  $("#clear-assign")?.addEventListener("click", async () => {
    if (!confirm("Delete ALL assignments and submissions?")) return;
    const batch = writeBatch(db);
    assignments.forEach(a => batch.delete(doc(db, "workshops", ws.id, "assignments", a.id)));
    await batch.commit();
    flash("Assignments cleared.", "success");
    renderAssignmentsTab(ws);
  });
}

// ----- Results tab -----
async function renderResultsTab(ws) {
  const c = $("#tab-results");
  c.innerHTML = `<div class="loading-page"><span class="spinner"></span></div>`;

  const studentsSnap = await getDocs(collection(db, "workshops", ws.id, "students"));
  const students = studentsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const aSnap = await getDocs(collection(db, "workshops", ws.id, "assignments"));
  const assignments = aSnap.docs.map(d => ({ id: d.id, ...d.data() }));

  if (students.length === 0 || assignments.length === 0) {
    c.innerHTML = `<div class="card empty"><div class="empty-mark">∅</div><p>No data to compute yet.</p></div>`;
    return;
  }

  const results = computeMarks(ws, students, assignments);
  const rows = Object.values(results).sort((a, b) => b.totalMarks - a.totalMarks);
  const pw = ws.settings.peerSystemWeight ?? 100;
  const tw = ws.settings.teacherWeight ?? 0;
  const sumW = pw + tw;

  c.innerHTML = `
    <div class="section-header">
      <div>
        <h2 style="margin-bottom: 0.25rem;">Results</h2>
        <p class="text-mute text-small">Final = ${sumW > 0 ? `${Math.round(100 * pw / sumW)}% peer-system + ${Math.round(100 * tw / sumW)}% teacher` : 'peer-system only'}.</p>
      </div>
      <button class="btn btn-ghost" id="export-results">Export CSV</button>
    </div>

    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Student</th>
            <th>Peer</th>
            <th>Eval</th>
            <th>Peer-system</th>
            <th>Teacher</th>
            <th>Final / ${ws.settings.totalMarks}</th>
            <th>Done</th>
            <th>Reasons</th>
            <th>Consist.</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(r => `
            <tr>
              <td><strong>${escapeHtml(r.name)}</strong></td>
              <td>${r.peerMarks.toFixed(2)}</td>
              <td>${r.evalMarks.toFixed(2)}</td>
              <td>${r.peerSystemMark.toFixed(2)}</td>
              <td>${r.teacherMark != null ? r.teacherMark.toFixed(2) : '<span class="text-mute">—</span>'}</td>
              <td><strong style="color: var(--accent); font-family: var(--serif); font-size: 1.1rem;">${r.totalMarks.toFixed(2)}</strong></td>
              <td><span class="badge ${r.breakdown.completionRatio === 1 ? 'badge-success' : 'badge-warning'}">${Math.round(r.breakdown.completionRatio * 100)}%</span></td>
              <td>${Math.round((r.breakdown.reasonRatio || 0) * 100)}%</td>
              <td>${Math.round((r.breakdown.consistencyRatio || 0) * 100)}%</td>
              <td><button class="btn btn-ghost btn-sm" onclick="window.__viewFb('${r.studentId}')">Details</button></td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>

    <div class="card mt-3">
      <h4 class="mb-2">How marks are computed</h4>
      <p class="text-small text-mute" style="line-height: 1.7;">
        <strong>Peer marks</strong> = (avg points received from completed peer evaluations / max rubric points) × ${ws.settings.peerMarks}.<br/>
        <strong>Evaluation marks</strong> = (0.5 × completion rate + 0.25 × reason rate + 0.25 × consistency rate) × ${ws.settings.submissionMarks}.<br/>
        <strong>Reason rate</strong> uses graded scoring: 0 if &lt; 15 chars, 0.5 for short phrases, 1.0 for ≥ 40 chars with sentence punctuation or ≥ 8 words.<br/>
        <strong>Consistency</strong> compares each evaluator's total to the average given by other evaluators of the same presenter (closer = higher).<br/>
        <strong>Final</strong> = (peer-system weight × peer-system mark + teacher weight × teacher mark) / total weight. If no teacher mark is recorded for a student, the peer-system mark is used directly.
      </p>
    </div>
  `;

  $("#export-results").addEventListener("click", () => {
    const out = [["Name", "Peer marks", "Eval marks", "Peer-system mark", "Teacher mark", "Teacher comment", "Final mark", "Completion %", "Reasons %", "Consistency %"]];
    rows.forEach(r => {
      out.push([
        r.name,
        r.peerMarks.toFixed(2),
        r.evalMarks.toFixed(2),
        r.peerSystemMark.toFixed(2),
        r.teacherMark != null ? r.teacherMark.toFixed(2) : "",
        r.teacherComment || "",
        r.totalMarks.toFixed(2),
        Math.round(r.breakdown.completionRatio * 100),
        Math.round((r.breakdown.reasonRatio || 0) * 100),
        Math.round((r.breakdown.consistencyRatio || 0) * 100)
      ]);
    });
    downloadCSV(`${ws.title}-results.csv`, out);
  });

  // ----- Per-student feedback view (modal) -----
  window.__viewFb = (sid) => {
    const r = results[sid];
    if (!r) return;
    const received = r.received.filter(a => a.completed);

    const overlay = document.createElement("div");
    overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:100;display:grid;place-items:center;padding:1rem;overflow:auto;";
    overlay.innerHTML = `
      <div class="card-elevated" style="max-width: 720px; width: 100%; max-height: 90vh; overflow-y: auto;">
        <div class="card-header">
          <div>
            <span class="eyebrow">Feedback received by</span>
            <h2 style="margin-top: 0.25rem;">${escapeHtml(r.name)}</h2>
          </div>
          <button class="btn btn-ghost btn-sm" onclick="this.closest('.fb-overlay').remove()">Close</button>
        </div>
        <p class="text-small text-mute mb-2">${received.length} evaluation${received.length === 1 ? '' : 's'} received from peers (anonymous).</p>
        ${received.length === 0 ? '<p class="text-mute">No completed evaluations yet.</p>' : received.map((ev, idx) => `
          <div class="card mb-2" style="margin-bottom: 1rem; background: var(--bg);">
            <strong class="text-small text-mute text-mono">Reviewer #${idx + 1}</strong>
            ${(ev.scores || []).map(sc => {
              const cr = ws.rubric.find(c => c.id === sc.criterionId);
              const lv = cr?.levels?.[sc.levelIndex];
              return `
                <div style="margin-top: 0.75rem; padding-top: 0.5rem; border-top: 1px solid var(--line-soft);">
                  <div class="flex justify-between items-center">
                    <strong>${escapeHtml(cr?.name || 'Criterion')}</strong>
                    <span class="badge badge-info">${lv ? escapeHtml(lv.label) : ''} · ${sc.points} pts</span>
                  </div>
                  ${sc.reason ? `<p class="text-small mt-1" style="color: var(--ink-soft); font-style: italic;">"${escapeHtml(sc.reason)}"</p>` : '<p class="text-small text-mute mt-1">(no reason provided)</p>'}
                </div>
              `;
            }).join("")}
            ${ev.overallComment ? `
              <div style="margin-top: 0.75rem; padding-top: 0.5rem; border-top: 1px solid var(--line-soft);">
                <strong class="text-small">Overall comment:</strong>
                <p class="text-small mt-1" style="color: var(--ink-soft);">${escapeHtml(ev.overallComment)}</p>
              </div>
            ` : ""}
          </div>
        `).join("")}
        ${r.teacherComment ? `
          <div class="card mb-2" style="background: var(--accent-soft); border-color: var(--accent);">
            <strong class="text-small text-mono" style="color: var(--accent);">Teacher comment</strong>
            <p class="mt-1">${escapeHtml(r.teacherComment)}</p>
          </div>
        ` : ""}
      </div>
    `;
    overlay.classList.add("fb-overlay");
    document.body.appendChild(overlay);
    overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.remove(); });
  };
}

// ----- Teacher Marks tab -----
async function renderTeacherMarksTab(ws) {
  const c = $("#tab-teacher");
  c.innerHTML = `<div class="loading-page"><span class="spinner"></span></div>`;

  const studentsSnap = await getDocs(collection(db, "workshops", ws.id, "students"));
  const students = studentsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const aSnap = await getDocs(collection(db, "workshops", ws.id, "assignments"));
  const assignments = aSnap.docs.map(d => ({ id: d.id, ...d.data() }));

  // Compute peer-system marks so the teacher can see them while marking
  const results = (students.length && assignments.length) ? computeMarks(ws, students, assignments) : {};
  const teacherMarks = ws.teacherMarks || {};
  const totalMax = ws.settings.totalMarks;

  if (students.length === 0) {
    c.innerHTML = `<div class="card empty"><div class="empty-mark">∅</div><p>Add students first.</p></div>`;
    return;
  }

  c.innerHTML = `
    <div class="section-header">
      <div>
        <h2 style="margin-bottom: 0.25rem;">Teacher marks &amp; comments</h2>
        <p class="text-mute text-small">Enter your own mark (out of ${totalMax}) and an optional comment for each student. The Results tab blends these with the peer-system marks using the weighting in Settings.</p>
      </div>
      <button class="btn btn-primary" id="save-teacher-marks">Save all</button>
    </div>

    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Student</th>
            <th>Presentation</th>
            <th>Peer-system</th>
            <th>Your mark / ${totalMax}</th>
            <th>Your comment</th>
          </tr>
        </thead>
        <tbody>
          ${students.map(s => {
            const psm = results[s.id]?.peerSystemMark;
            const tm = teacherMarks[s.id] || {};
            return `
              <tr>
                <td><strong>${escapeHtml(s.name)}</strong></td>
                <td class="text-small text-mute">${escapeHtml(s.presentationTitle || '—')}</td>
                <td>${psm != null ? psm.toFixed(2) : '<span class="text-mute">—</span>'}</td>
                <td>
                  <input type="number" min="0" max="${totalMax}" step="0.1" data-sid="${s.id}" data-k="mark" value="${tm.mark != null ? tm.mark : ''}" style="width: 100px;" />
                </td>
                <td>
                  <textarea data-sid="${s.id}" data-k="comment" rows="2" placeholder="Optional comment for the student" style="min-height: 50px;">${escapeHtml(tm.comment || '')}</textarea>
                </td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>

    <div class="card mt-3">
      <h4 class="mb-2">Tip</h4>
      <p class="text-small text-mute">You can leave any student blank — they'll receive their peer-system mark unchanged. Marks save in bulk via the button above; you can also press the button after editing a few rows.</p>
    </div>
  `;

  $("#save-teacher-marks").addEventListener("click", async () => {
    const updated = { ...teacherMarks };
    for (const s of students) {
      const markInput = c.querySelector(`input[data-sid="${s.id}"][data-k="mark"]`);
      const commentInput = c.querySelector(`textarea[data-sid="${s.id}"][data-k="comment"]`);
      const markVal = markInput.value.trim();
      const commentVal = commentInput.value.trim();
      if (markVal === "" && commentVal === "") {
        delete updated[s.id];
      } else {
        const m = markVal === "" ? null : Number(markVal);
        if (m != null && (isNaN(m) || m < 0 || m > totalMax)) {
          return flash(`Invalid mark for ${s.name} (must be 0–${totalMax}).`, "error");
        }
        updated[s.id] = { mark: m, comment: commentVal };
      }
    }
    await updateDoc(doc(db, "workshops", ws.id), { teacherMarks: updated });
    ws.teacherMarks = updated;
    flash("Teacher marks saved.", "success");
    // Refresh results tab so it shows the new totals
    await renderResultsTab(ws);
  });
}

// ----- Settings tab -----
function renderSettingsTab(ws) {
  const c = $("#tab-settings");
  const loginMode = ws.loginMode || "code";
  c.innerHTML = `
    <div class="card">
      <h3 class="mb-2">Workshop status</h3>
      <p class="text-mute text-small mb-2">Status controls whether students can access and submit evaluations.</p>
      <div class="flex gap-1 flex-wrap">
        <button class="btn btn-ghost" data-status="setup">Setup</button>
        <button class="btn btn-ghost" data-status="open">Open (students can submit)</button>
        <button class="btn btn-ghost" data-status="closed">Closed</button>
      </div>
      <div class="hint mt-1">Current: <strong>${ws.status || 'setup'}</strong></div>
    </div>

    <div class="card">
      <h3 class="mb-2">Student login mode</h3>
      <p class="text-mute text-small mb-2">
        Choose how students sign in to this workshop.
        ${loginMode === 'studentId'
          ? 'They are currently signing in with their <strong>Student ID</strong>.'
          : 'They are currently signing in with the generated <strong>access code (PIN)</strong>.'}
        You can change this at any time — both fields are kept on each student record.
      </p>
      <div class="flex gap-1 flex-wrap">
        <label class="level-option ${loginMode === 'code' ? 'selected' : ''}" style="max-width: 320px;">
          <input type="radio" name="login-mode" value="code" ${loginMode === 'code' ? 'checked' : ''} />
          <div class="level-label">Access code (PIN)</div>
          <div class="level-desc">Each student gets a generated 6-character code. Best for existing units already using PIN codes.</div>
        </label>
        <label class="level-option ${loginMode === 'studentId' ? 'selected' : ''}" style="max-width: 320px;">
          <input type="radio" name="login-mode" value="studentId" ${loginMode === 'studentId' ? 'checked' : ''} />
          <div class="level-label">Student ID</div>
          <div class="level-desc">Students sign in with the ID you upload — no mail-merge needed.</div>
        </label>
      </div>
    </div>

    <div class="card">
      <h3 class="mb-2">Marking scheme</h3>
      <div class="field-row">
        <div class="field">
          <label>Total marks</label>
          <input type="number" id="set-total" value="${ws.settings.totalMarks}" min="1" />
        </div>
        <div class="field">
          <label>Peer marks share</label>
          <input type="number" id="set-peer" value="${ws.settings.peerMarks}" min="0" step="0.5" />
        </div>
        <div class="field">
          <label>Evaluation marks share</label>
          <input type="number" id="set-eval" value="${ws.settings.submissionMarks}" min="0" step="0.5" />
        </div>
        <div class="field">
          <label>Reviewers per student</label>
          <input type="number" id="set-k" value="${ws.settings.evaluatorsPerStudent}" min="1" />
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label>Peer-system weight (%)</label>
          <input type="number" id="set-pw" value="${ws.settings.peerSystemWeight ?? 100}" min="0" max="100" />
          <div class="hint">Weight of marks computed by this app.</div>
        </div>
        <div class="field">
          <label>Teacher weight (%)</label>
          <input type="number" id="set-tw" value="${ws.settings.teacherWeight ?? 0}" min="0" max="100" />
          <div class="hint">Weight of your manually-entered marks.</div>
        </div>
      </div>
      <div class="field">
        <label>Workshop title</label>
        <input type="text" id="set-title" value="${escapeHtml(ws.title)}" />
      </div>
      <div class="field">
        <label>Description</label>
        <textarea id="set-desc">${escapeHtml(ws.description || '')}</textarea>
      </div>
      <button class="btn btn-primary" id="save-settings">Save settings</button>
    </div>
  `;

  // Make the radio cards behave like the eval-form level options.
  $$("label.level-option", c).forEach(opt => {
    opt.addEventListener("click", () => {
      $$("label.level-option", c).forEach(o => o.classList.remove("selected"));
      opt.classList.add("selected");
      const radio = opt.querySelector("input[type=radio]");
      if (radio) radio.checked = true;
    });
  });

  $$("[data-status]", c).forEach(b => {
    b.addEventListener("click", async () => {
      await updateDoc(doc(db, "workshops", ws.id), { status: b.dataset.status });
      flash(`Status set to ${b.dataset.status}.`, "success");
      renderWorkshop(ws.id);
    });
  });

  $("#save-settings").addEventListener("click", async () => {
    const settings = {
      totalMarks: Number($("#set-total").value),
      peerMarks: Number($("#set-peer").value),
      submissionMarks: Number($("#set-eval").value),
      evaluatorsPerStudent: Number($("#set-k").value),
      peerSystemWeight: Number($("#set-pw").value),
      teacherWeight: Number($("#set-tw").value)
    };
    if (settings.peerMarks + settings.submissionMarks > settings.totalMarks) {
      return flash("Peer + eval shares cannot exceed total.", "error");
    }
    if (settings.peerSystemWeight + settings.teacherWeight <= 0) {
      return flash("Weights cannot both be zero.", "error");
    }
    const selectedMode = c.querySelector('input[name="login-mode"]:checked')?.value || "code";
    await updateDoc(doc(db, "workshops", ws.id), {
      settings,
      loginMode: selectedMode,
      title: $("#set-title").value.trim(),
      description: $("#set-desc").value.trim()
    });
    flash("Settings saved.", "success");
    renderWorkshop(ws.id);
  });
}
