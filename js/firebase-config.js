// ============================================================
// Firebase Configuration
// ============================================================
// 1. Go to https://console.firebase.google.com/
// 2. Create a new project (or use an existing one)
// 3. Project Settings → General → Your apps → Add web app
// 4. Copy the firebaseConfig object below and paste in your values
// 5. Enable Firestore Database (Build → Firestore Database → Create database)
//    Start in TEST mode initially, then update rules (see README).
// 6. Enable Firebase Authentication (Build → Authentication → Get started)
//    Then under "Sign-in method", enable Email/Password.
// 7. Under Authentication → Users, click "Add user" to create one or more
//    admin accounts. They will sign in via the Admin login page with the
//    email + password you set here.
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
// Admin authentication is now handled by Firebase Authentication.
// Anyone you create as a user in the Firebase console (Authentication
// → Users) can sign in to the admin dashboard. There is no longer a
// shared/hardcoded password baked into this file.
// ============================================================

// Export to window for use in other scripts
window.__APP_CONFIG__ = { firebaseConfig };
