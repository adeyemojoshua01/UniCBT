/* firebase-config.js — AcademyCBT Firebase web-app settings.
   (These values are safe to be public; Firebase rules and authorized domains protect the project.) */
window.ATLAS_FIREBASE = {
  apiKey: "AIzaSyAPMGneW4zFV-6MSiqsue5TPqG-U6HDcOM",
  authDomain: "academycbt.vercel.app" , /* your own domain; vercel.json forwards /__/auth/ to Firebase */
  projectId: "academycbt-92669",
  storageBucket: "academycbt-92669.firebasestorage.app",
  messagingSenderId: "354419462959",
  appId: "1:354419462959:web:fa26491655cbc9728a47da"
};
/* true  = new users must click the link in a verification email before they can use the app
   false = they can use the app straight after creating the account */
window.ATLAS_REQUIRE_VERIFIED = true;
window.ATLAS_GOOGLE_CLIENT_ID = "2234354419462959-9vlp8f0frg339mv3d0s9rp97mqj59pk24.apps.googleusercontent.com"

