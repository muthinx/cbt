// Import Firebase Modular SDK v10
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

// =========================================================
// GANTI KONFIGURASI DI BAWAH DENGAN MILIK PROYEK FIREBASE ANDA
// =========================================================
const firebaseConfig = {
    apiKey: "AIzaSyDDQGXcB9q8NR2AULWReSom_QwCEdy3HOY",
    authDomain: "cbt-pdf-ellfirdaus.firebaseapp.com",
    projectId: "cbt-pdf-ellfirdaus",
    storageBucket: "cbt-pdf-ellfirdaus.firebasestorage.app",
    messagingSenderId: "669647592887",
    appId: "1:669647592887:web:abd5af43f9e0f1d76c9c32",
    measurementId: "G-2JRDGHXBLF"
};

// Aplikasi Utama
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

// Aplikasi Sekunder (Khusus Admin saat membuat akun Santri via CSV
// agar tidak mengganggu/mengganti sesi login Admin yang sedang aktif)
export const secondaryApp = initializeApp(firebaseConfig, "SecondaryApp");
export const secondaryAuth = getAuth(secondaryApp);