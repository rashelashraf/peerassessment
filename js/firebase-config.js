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
  apiKey: "AIzaSyBcUed10qppJN9WIp8ytOU1xpdOgWkV7-M",
  authDomain: "peer-eval-fec2f.firebaseapp.com",
  projectId: "peer-eval-fec2f",
  storageBucket: "peer-eval-fec2f.firebasestorage.app",
  messagingSenderId: "64168002069",
  appId: "1:64168002069:web:4af79b5be6602b913d441c",
  measurementId: "G-4KY7880ZXP"
};

// ============================================================
// Admin authentication is now handled by Firebase Authentication.
// Anyone you create as a user in the Firebase console (Authentication
// → Users) can sign in to the admin dashboard. There is no longer a
// shared/hardcoded password baked into this file.
// ============================================================

// Export to window for use in other scripts
window.__APP_CONFIG__ = { firebaseConfig };
