# Peer Review — A Workshop System for Student Presentations

A static, GitHub-hostable web app for running Moodle-Workshop-style peer evaluations of student presentations. Backed by Firebase Firestore, no backend code to deploy.

## Features

- **Workshop management** — create workshops with custom title, description, and marking schemes
- **Configurable rubric** — any number of criteria, any number of levels per criterion, customizable points
- **Random assignment** — automatically pair students so each evaluates `k` peers and is reviewed by ~`k` others (with balanced load)
- **Student portal** — students log in with either a unique access code (PIN) or their student ID (configurable per workshop), see only their own assignments, and submit evaluations against the rubric
- **Two-part marks** — students earn marks both from peer ratings *and* for the quality of evaluations they themselves submit
- **Evaluation quality scoring** — based on completion rate, written reasoning, and consistency with the cohort
- **Results dashboard** — sortable results table, CSV export, per-student breakdown
- **Status workflow** — Setup → Open → Closed lifecycle controlling student access
- **Anonymous reviews** — students do not see who reviewed them; they only see their final marks once the workshop is closed

## Tech stack

- **HTML / CSS / vanilla JS** (ES modules)
- **Firebase Firestore** as the database (free tier is sufficient for typical class sizes)
- **No build step** — drop the files on GitHub Pages and you're done

---

## Setup

### 1. Create a Firebase project

1. Go to [console.firebase.google.com](https://console.firebase.google.com/) and click **Add project**.
2. Name it (e.g. `peer-review`) and finish the wizard.
3. In the project, click **Build → Firestore Database → Create database**.
4. Start in **test mode** for now (we'll tighten the rules below).
5. Pick a region close to your students.

### 2. Add a web app & copy the config

1. In the Firebase console, click the gear icon → **Project settings**.
2. Under **Your apps**, click the `</>` web icon, register a nickname, skip hosting.
3. Copy the `firebaseConfig` object that appears.

### 3. Configure this project

Open `js/firebase-config.js` and replace the placeholder values with the ones from Firebase:

```js
const firebaseConfig = {
  apiKey: "AIza...",
  authDomain: "your-project.firebaseapp.com",
  projectId: "your-project-id",
  storageBucket: "your-project.appspot.com",
  messagingSenderId: "...",
  appId: "..."
};
```

There is no shared admin password to set in this file anymore — admins sign in with their own email + password via Firebase Authentication (next step).

### 4. Enable Firebase Authentication & create admin user(s)

1. In the Firebase console, go to **Build → Authentication → Get started**.
2. Under the **Sign-in method** tab, click **Email/Password** and enable it. Leave "Email link (passwordless sign-in)" off.
3. Switch to the **Users** tab and click **Add user**.
4. Enter the email and a strong password for your first admin account, then click **Add user**.
5. Repeat for any co-instructors or tutors who need admin access.

> **Anyone you add as a user here can sign in to the admin dashboard.** Only create accounts for people you trust. To remove an admin later, delete their user record in the Firebase Authentication → Users tab.

### 5. Set Firestore security rules

In Firebase, go to **Firestore Database → Rules** and paste the contents of [`firestore.rules`](./firestore.rules) (also shown below).

```js
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /workshops/{workshopId} {
      allow read: if true;
      // Only signed-in Firebase Auth users (admins) can edit workshop config.
      allow write: if request.auth != null;

      match /students/{studentId} {
        allow read: if true;
        allow write: if request.auth != null;
      }

      match /assignments/{assignmentId} {
        allow read: if true;
        // Open so students (who don't have Firebase Auth accounts) can submit.
        allow write: if true;
      }
    }
  }
}
```

> **Security note:** because students don't authenticate with Firebase, the `assignments` subcollection allows unauthenticated writes — this is what lets a student submit an evaluation using just their access code or student ID. This is fine for low-stakes classroom peer review. If you want stronger guarantees for graded coursework, see *Hardening* below.

### 6. Deploy on GitHub Pages

```bash
git init
git add .
git commit -m "Initial commit"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/peer-review.git
git push -u origin main
```

Then on GitHub:

1. Go to the repo → **Settings → Pages**.
2. Under **Source**, pick **Deploy from a branch** → `main` → `/ (root)` → **Save**.
3. After a minute, your site is live at `https://YOUR-USERNAME.github.io/peer-review/`.

---

## Usage

### As a teacher / administrator

1. Open the site → **Teacher / Administrator** → enter the email and password of an admin account you created in the Firebase console.
2. Click **+ New Workshop**, fill in title, total marks, and the share between peer marks and evaluation marks.
3. **Rubric tab** — edit the default 3-criterion rubric or add your own. Each criterion has a name, description, and any number of levels (each with a label, points, and description).
4. **Students tab** — add students individually or use **Bulk add** (one per line). Accepted formats: `Name`, `Name, Presentation title`, `Student ID, Name`, or `Student ID, Name, Presentation title`. Export the codes via **Export codes/IDs** to share with your class.
5. **Login mode (Settings tab)** — choose how students sign in:
   - **Access code (PIN)** — each student gets a generated 6-character code that you share with them (e.g. via mail merge). This is the default and preserves the behaviour of existing workshops.
   - **Student ID** — students sign in with their own ID, which you provide when adding them. No per-student code distribution needed; just share the workshop link and tell the class to enter their student ID.

   Both fields are stored on every student record, so you can switch modes later without re-importing.
6. **Assignments tab** — click **Generate assignments** to randomly pair every student with `k` peers to evaluate.
7. **Settings tab** → set status to **Open**. Students can now submit evaluations.
8. Once submissions are in, set status to **Closed** to lock submissions and reveal final marks to students.
9. **Results tab** — view the leaderboard, see per-student breakdowns, export CSV.

### As a student

1. Receive workshop ID + access code from your teacher (or use the share link).
2. Open the site → **Student** → enter your access code.
3. See your assignments — click **Evaluate**.
4. For each criterion, pick the level that best matches the presentation, and write a short reason. Reasons matter: they boost your own *evaluation marks*.
5. Submit. You can edit your evaluation anytime while the workshop is open.
6. When the workshop closes, your final mark appears at the top of the page.

---

## How marks are computed

For a workshop with `totalMarks = T`, split into `peerMarks = P` and `submissionMarks = E` (so `P + E ≤ T`):

### Peer marks (out of `P`)

```
peerMarks = (avg points received from completed peer evaluations / max rubric points) × P
```

Where *max rubric points* = sum of the highest-point level across each criterion.

### Evaluation marks (out of `E`)

A weighted blend of three quality signals over the evaluations the student themselves submitted:

```
evaluationQuality = 0.5 × completionRatio
                  + 0.25 × reasonRatio
                  + 0.25 × consistencyRatio

evalMarks = evaluationQuality × E
```

- **completionRatio** — fraction of assigned evaluations the student actually completed
- **reasonRatio** — average of a per-slot graded score (0, 0.5, or 1) across all rubric scores submitted:
  - `0` if the reason is empty or under 15 characters (e.g. "ok", "good job")
  - `0.5` if it's between 15 and 39 characters, OR longer than that without sentence punctuation or ≥ 8 words (a short phrase)
  - `1` if it's at least 40 characters AND contains sentence punctuation (`.`, `!`, `?`) OR has at least 8 words (a real sentence)
- **consistencyRatio** — for each evaluation the student gave, how close their total score was to the average given by other evaluators of the same presenter (closer = higher, normalized by max rubric points)

The weights (0.5 / 0.25 / 0.25) and the reasoning thresholds are defined in `js/utils.js → computeMarks()` and `scoreReason()` — adjust to taste.

### Peer-system mark

```
peerSystemMark = min(T, peerMarks + evalMarks)
```

### Final mark — weighted with the teacher's mark

You can enter your own mark and comment per student in the **Teacher Marks** tab. The final mark is then a weighted blend:

```
finalMark = (peerSystemWeight × peerSystemMark + teacherWeight × teacherMark) / (peerSystemWeight + teacherWeight)
```

The default split is **20% peer-system / 80% teacher** — change it in workshop settings. If you don't enter a teacher mark for a student, that student's final mark equals their peer-system mark.

### Comments and feedback

- Each evaluation can include a per-criterion **reason** (recommended) and an **overall comment** (optional).
- Once the workshop is **closed**, every student sees: (a) all anonymous reviewer comments they received, and (b) the teacher's comment if one was entered.
- The admin can view the full feedback for any student via the **Details** button on the Results tab.

---

## File layout

```
peer-review/
├── index.html              # Landing page
├── admin.html              # Teacher / admin dashboard
├── student.html            # Student portal
├── css/
│   └── styles.css          # All styling (no framework)
├── js/
│   ├── firebase-config.js  # YOUR Firebase credentials + admin password
│   ├── utils.js            # Shared logic, Firestore helpers, marks formula
│   ├── admin.js            # Admin dashboard logic
│   └── student.js          # Student portal logic
├── firestore.rules         # Suggested Firestore security rules
├── README.md
└── .gitignore
```

---

## Customization

- **Adjust evaluation-mark weights:** edit the `0.5 / 0.25 / 0.25` line in `js/utils.js → computeMarks()`.
- **Change required reason length:** the `>= 5` threshold is in the same function.
- **Change colors / fonts:** all theme variables are at the top of `css/styles.css` (`--accent`, `--bg`, etc.).
- **Default rubric:** the seed rubric is defined in `js/admin.js → createWorkshop()`.

---

## Hardening (optional, for graded use)

The default setup uses Firebase Auth for admins, but leaves student submissions open (the `assignments` collection allows unauthenticated writes) so students can submit with just an access code or student ID. For graded coursework where you want stronger guarantees, you can convert students to authenticated users too:

1. In Firebase Authentication, enable **Anonymous** sign-in (or **Email link** if you want students tied to their real email).
2. In `student.js`, call `signInAnonymously(auth)` (or send a sign-in link) after the access-code check passes.
3. Tighten the `assignments` rule so writes require `request.auth != null` — and ideally that the assignment's `evaluatorId` matches the student record claimed by the signed-in session.
4. Optionally restrict admin access further by checking `request.auth.uid` against a hard-coded admin UID, instead of allowing any signed-in Firebase user.

This is a more involved change — happy to help if you'd like to extend the project.

---

## Troubleshooting

- **"Missing firebase-config.js"** alert — you forgot to fill in `js/firebase-config.js`.
- **Admin sign-in fails with "auth/configuration-not-found"** — you haven't enabled Email/Password sign-in in **Authentication → Sign-in method** in the Firebase console.
- **Admin sign-in fails with "Incorrect email or password"** — make sure you created the user under **Authentication → Users** in the Firebase console (not just typed a new email into the login form). The app does not register new admins from the login page; this is intentional, so randoms can't sign themselves up.
- **"Permission denied"** in console after a workshop edit — your Firestore rules are too strict, or you're not signed in as an admin. Make sure the rules match the snippet in `firestore.rules` and that you're logged in.
- **Students can't sign in** — verify the workshop ID in the URL (`?w=...`) and that the access code (or student ID, depending on the workshop's login mode) matches exactly. Codes are case-insensitive; student IDs are also case-insensitive and trimmed.
- **GitHub Pages 404** — make sure you pushed to the `main` branch and selected `/ (root)`.

---

## License

MIT — use freely for your courses.
