// WRP v2 — Configuration Firebase
// Importé par toutes les pages — ne jamais versionner les clés en prod

import { initializeApp }   from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getAuth }         from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { getFirestore }    from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { getDatabase }     from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { getStorage }      from "https://www.gstatic.com/firebasejs/10.12.0/firebase-storage.js";

const firebaseConfig = {
  apiKey:            "AIzaSyCOKKMlKBWpb46zKv5rmMsYWgkMaD9MLmg",
  authDomain:        "wrpv-adae0.firebaseapp.com",
  databaseURL:       "https://wrpv-adae0-default-rtdb.europe-west1.firebasedatabase.app",
  projectId:         "wrpv-adae0",
  storageBucket:     "wrpv-adae0.firebasestorage.app",
  messagingSenderId: "134828120935",
  appId:             "1:134828120935:web:5182a34a497e38a819adc2",
  measurementId:     "G-ZWGMFMML4R"
};

const app = initializeApp(firebaseConfig);

export const auth    = getAuth(app);
export const db      = getFirestore(app);
export const rtdb    = getDatabase(app);
export const storage = getStorage(app);
export default app;
