import { auth, db } from "./firebase-config.js";
import {
    signInWithEmailAndPassword,
    signOut,
    onAuthStateChanged,
    setPersistence,
    browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import {
    doc,
    getDoc
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

// =========================================================
// HELPER: Konversi NISN & NISM ke format Firebase Auth
// =========================================================
export function nisnToEmail(nisn) {
    return `${String(nisn).trim()}@santri.cbt`;
}

export function formatNismPassword(nism) {
    let pass = String(nism).trim();
    // Firebase Auth minimal 6 karakter; jika kurang, tambahkan padding '00'
    while (pass.length < 6) {
        pass += "0";
    }
    return pass;
}

// =========================================================
// AMBIL DATA USER DARI FIRESTORE users/{uid}
// =========================================================
export async function getUserProfile(uid) {
    const userRef = doc(db, "users", uid);
    const snap = await getDoc(userRef);
    if (!snap.exists()) return null;
    return snap.data();
}

// =========================================================
// REDIRECT SESUAI ROLE
// =========================================================
export function redirectByRole(role) {
    if (role === "admin") {
        window.location.href = "admin.html";
    } else if (role === "proktor") {
        window.location.href = "proktor.html";
    } else if (role === "santri") {
        window.location.href = "santri.html";
    } else {
        alert("Role akun tidak dikenali. Hubungi Administrator.");
        signOut(auth);
    }
}

// =========================================================
// PROTEKSI HALAMAN (GUARD)
// Dipanggil di admin.js, proktor.js, santri.js
// =========================================================
export function requireRole(allowedRole) {
    return new Promise((resolve, reject) => {
        onAuthStateChanged(auth, async (user) => {
            if (!user) {
                window.location.href = "index.html";
                return reject("Belum login");
            }

            try {
                const profile = await getUserProfile(user.uid);
                if (!profile) {
                    alert("Data profil tidak ditemukan di Firestore.");
                    await signOut(auth);
                    window.location.href = "index.html";
                    return reject("Profil tidak ada");
                }

                if (profile.aktif === false) {
                    alert("Akun Anda dinonaktifkan.");
                    await signOut(auth);
                    window.location.href = "index.html";
                    return reject("Akun nonaktif");
                }

                if (profile.role !== allowedRole) {
                    // Salah halaman, lempar ke halaman role yang benar
                    redirectByRole(profile.role);
                    return reject("Role tidak sesuai");
                }

                resolve({ user, profile });
            } catch (err) {
                console.error("Guard error:", err);
                window.location.href = "index.html";
                reject(err);
            }
        });
    });
}

// =========================================================
// LOGIKA HALAMAN LOGIN (Hanya berjalan di index.html)
// =========================================================
const santriLoginForm = document.getElementById("santriLoginForm");
const staffLoginForm = document.getElementById("staffLoginForm");
const loginMessage = document.getElementById("loginMessage");
const loginTabs = document.querySelectorAll(".login-tab");

if (santriLoginForm && staffLoginForm) {
    // Cek jika user sudah login sebelumnya, langsung arahkan ke halaman role
    onAuthStateChanged(auth, async (user) => {
        if (user) {
            try {
                const profile = await getUserProfile(user.uid);
                if (profile && profile.aktif !== false && profile.role) {
                    redirectByRole(profile.role);
                }
            } catch (e) {
                console.error(e);
            }
        }
    });

    // Tab switching
    loginTabs.forEach(tab => {
        tab.addEventListener("click", () => {
            loginTabs.forEach(t => t.classList.remove("active"));
            tab.classList.add("active");
            hideMessage();

            const target = tab.getAttribute("data-tab");
            if (target === "santri") {
                santriLoginForm.classList.remove("hidden");
                staffLoginForm.classList.add("hidden");
            } else {
                staffLoginForm.classList.remove("hidden");
                santriLoginForm.classList.add("hidden");
            }
        });
    });

    function showMessage(msg) {
        loginMessage.textContent = msg;
        loginMessage.classList.remove("hidden");
    }

    function hideMessage() {
        loginMessage.textContent = "";
        loginMessage.classList.add("hidden");
    }

    // Login Santri (NISN + NISM)
    santriLoginForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        hideMessage();

        const nisn = document.getElementById("santriNisn").value.trim();
        const nism = document.getElementById("santriNism").value.trim();
        const btn = document.getElementById("btnLoginSantri");

        if (!nisn || !nism) {
            showMessage("NISN dan NISM wajib diisi.");
            return;
        }

        btn.disabled = true;
        btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Memproses...`;

        try {
            await setPersistence(auth, browserLocalPersistence);
            const email = nisnToEmail(nisn);
            const password = formatNismPassword(nism);
            const cred = await signInWithEmailAndPassword(auth, email, password);

            const profile = await getUserProfile(cred.user.uid);
            if (!profile) {
                await signOut(auth);
                showMessage("Akun santri belum terdaftar di sistem.");
                return;
            }
            if (profile.role !== "santri") {
                await signOut(auth);
                showMessage("Akun ini bukan akun santri.");
                return;
            }
            if (profile.aktif === false) {
                await signOut(auth);
                showMessage("Akun santri dinonaktifkan oleh Admin.");
                return;
            }

            redirectByRole("santri");
        } catch (err) {
            console.error(err);
            showMessage("Login gagal. Periksa kembali NISN dan NISM Anda.");
        } finally {
            btn.disabled = false;
            btn.innerHTML = `<i class="fa-solid fa-right-to-bracket"></i> Masuk sebagai Santri`;
        }
    });

    // Login Staff (Admin / Proktor dengan Email)
    staffLoginForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        hideMessage();

        const email = document.getElementById("staffEmail").value.trim();
        const password = document.getElementById("staffPassword").value.trim();
        const btn = document.getElementById("btnLoginStaff");

        if (!email || !password) {
            showMessage("Email dan password wajib diisi.");
            return;
        }

        btn.disabled = true;
        btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Memproses...`;

        try {
            await setPersistence(auth, browserLocalPersistence);
            const cred = await signInWithEmailAndPassword(auth, email, password);
            const profile = await getUserProfile(cred.user.uid);

            if (!profile) {
                await signOut(auth);
                showMessage("Profil akun tidak ditemukan di Firestore.");
                return;
            }
            if (profile.aktif === false) {
                await signOut(auth);
                showMessage("Akun Anda dinonaktifkan.");
                return;
            }
            if (profile.role !== "admin" && profile.role !== "proktor") {
                await signOut(auth);
                showMessage("Akun ini tidak memiliki akses panel Admin/Proktor.");
                return;
            }

            redirectByRole(profile.role);
        } catch (err) {
            console.error(err);
            showMessage("Login gagal. Periksa kembali email dan password Anda.");
        } finally {
            btn.disabled = false;
            btn.innerHTML = `<i class="fa-solid fa-right-to-bracket"></i> Masuk sebagai Admin / Proktor`;
        }
    });
}

// =========================================================
// TOMBOL LOGOUT GLOBAL (Di admin.html, proktor.html, santri.html)
// =========================================================
const btnLogout = document.getElementById("btnLogout");
if (btnLogout) {
    btnLogout.addEventListener("click", async () => {
        const yakin = confirm("Apakah Anda yakin ingin keluar?");
        if (!yakin) return;
        try {
            await signOut(auth);
            window.location.href = "index.html";
        } catch (err) {
            alert("Gagal keluar: " + err.message);
        }
    });
}