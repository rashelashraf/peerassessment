// ============================================================
// Firebase Configuration
// ============================================================
// 1. Go to https://console.firebase.google.com/
// 2. Create a new project (or use an existing one)
// 3. Project Settings → General → Your apps → Add web app
// 4. Copy the firebaseConfig object below and paste in your values
// 5. Enable Firestore Database (Build → Firestore Database → Create database)
//    Start in TEST mode initially, then update rules (see README).
// ============================================================

const firebaseConfig = {
  apiKey: "AIzaSyDBjduHnfUkVPN8kcMjVd5oT6xdbOKStPY",
  authDomain: "peer-assessment-20834.firebaseapp.com",
  projectId: "peer-assessment-20834",
  storageBucket: "peer-assessment-20834.firebasestorage.app",
  messagingSenderId: "955716869743",
  appId: "1:955716869743:web:9af8e801b1781a54d2f79a",
  measurementId: "G-JX3B6FZ0QB"
};
// ============================================================
// Admin password — used to access the admin dashboard.
// Change this BEFORE you deploy. Anyone with this password
// can create/edit workshops.
// ============================================================
const ADMIN_PASSWORD = "admin123";

// Export to window for use in other scripts
window.__APP_CONFIG__ = { firebaseConfig, ADMIN_PASSWORD };
