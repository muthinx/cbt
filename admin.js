import { db, secondaryAuth } from "./firebase-config.js";
import { requireRole, nisnToEmail, formatNismPassword } from "./auth.js";
import {
    createUserWithEmailAndPassword,
    signOut as secondarySignOut
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import {
    collection,
    doc,
    getDoc,
    getDocs,
    setDoc,
    deleteDoc,
    updateDoc,
    query,
    where,
    onSnapshot,
    serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import {
    validateExamJson,
    splitExamForFirestore,
    reconstructExamJson,
    generateSixDigitToken,
    parseSantriCsv,
    downloadJsonFile,
    downloadCsvFile
} from "./soal.js";

// =========================================================
// STATE & ELEMEN DOM
// =========================================================
let currentAdmin = null;
let examsCache = [];
let sessionsCache = {};
let santriCache = [];
let proktorCache = [];
let nilaiCache = [];
let unsubExams = null;
let unsubSessions = null;

const adminHeaderName = document.getElementById("adminHeaderName");
const panelTabs = document.querySelectorAll(".panel-tab");
const tabAdminUjian = document.getElementById("tabAdminUjian");
const tabAdminSantri = document.getElementById("tabAdminSantri");
const tabAdminProktor = document.getElementById("tabAdminProktor");
const tabAdminRekap = document.getElementById("tabAdminRekap");

const jsonFileInput = document.getElementById("jsonFileInput");
const btnUploadJson = document.getElementById("btnUploadJson");
const jsonUploadStatus = document.getElementById("jsonUploadStatus");
const btnRefreshExams = document.getElementById("btnRefreshExams");
const adminExamTableBody = document.getElementById("adminExamTableBody");

const csvFileInput = document.getElementById("csvFileInput");
const btnUploadCsv = document.getElementById("btnUploadCsv");
const btnAddSantri = document.getElementById("btnAddSantri");
const csvUploadStatus = document.getElementById("csvUploadStatus");
const btnRefreshSantri = document.getElementById("btnRefreshSantri");
const adminSantriTableBody = document.getElementById("adminSantriTableBody");

const btnAddProktor = document.getElementById("btnAddProktor");
const btnRefreshProktor = document.getElementById("btnRefreshProktor");
const adminProktorTableBody = document.getElementById("adminProktorTableBody");
const proktorActionStatus = document.getElementById("proktorActionStatus");

const filterRekapUjian = document.getElementById("filterRekapUjian");
const filterRekapKelas = document.getElementById("filterRekapKelas");
const btnResetFilter = document.getElementById("btnResetFilter");
const adminRekapTableBody = document.getElementById("adminRekapTableBody");
const btnExportRekapCsv = document.getElementById("btnExportRekapCsv");

// Modal Global
const globalModal = document.getElementById("globalModal");
const modalTitle = document.getElementById("modalTitle");
const modalMessage = document.getElementById("modalMessage");
const modalOkBtn = document.getElementById("modalOkBtn");

// Modal Santri
const santriFormModal = document.getElementById("santriFormModal");
const santriModalTitle = document.getElementById("santriModalTitle");
const santriForm = document.getElementById("santriForm");
const santriEditUid = document.getElementById("santriEditUid");
const santriNama = document.getElementById("santriNama");
const santriNisn = document.getElementById("santriNisn");
const santriNism = document.getElementById("santriNism");
const santriNismGroup = document.getElementById("santriNismGroup");
const santriKelas = document.getElementById("santriKelas");
const santriAktif = document.getElementById("santriAktif");
const btnCancelSantriForm = document.getElementById("btnCancelSantriForm");
const btnSaveSantriForm = document.getElementById("btnSaveSantriForm");

// Modal Proktor
const proktorFormModal = document.getElementById("proktorFormModal");
const proktorModalTitle = document.getElementById("proktorModalTitle");
const proktorForm = document.getElementById("proktorForm");
const proktorEditUid = document.getElementById("proktorEditUid");
const proktorNama = document.getElementById("proktorNama");
const proktorEmail = document.getElementById("proktorEmail");
const proktorPassword = document.getElementById("proktorPassword");
const proktorPasswordGroup = document.getElementById("proktorPasswordGroup");
const proktorAktif = document.getElementById("proktorAktif");
const btnCancelProktorForm = document.getElementById("btnCancelProktorForm");
const btnSaveProktorForm = document.getElementById("btnSaveProktorForm");

function showModal(title, message) {
    modalTitle.textContent = title;
    modalMessage.textContent = message;
    globalModal.classList.remove("hidden");
}

modalOkBtn?.addEventListener("click", () => {
    globalModal.classList.add("hidden");
});

// =========================================================
// INISIALISASI & GUARD
// =========================================================
requireRole("admin").then(({ profile }) => {
    currentAdmin = profile;
    if (adminHeaderName) {
        adminHeaderName.textContent = profile.nama || "Admin";
    }
    initTabs();
    listenExamsAndSessions();
    loadSantriList();
    loadProktorList();
    listenRekapData();
}).catch(() => {});

// =========================================================
// TAB SWITCHING
// =========================================================
function initTabs() {
    panelTabs.forEach(tab => {
        tab.addEventListener("click", () => {
            panelTabs.forEach(t => t.classList.remove("active"));
            tab.classList.add("active");

            const target = tab.getAttribute("data-admin-tab");
            tabAdminUjian.classList.toggle("hidden", target !== "ujian");
            tabAdminSantri.classList.toggle("hidden", target !== "santri");
            tabAdminProktor.classList.toggle("hidden", target !== "proktor");
            tabAdminRekap.classList.toggle("hidden", target !== "rekap");
        });
    });
}

// =========================================================
// TAB 1: BANK UJIAN & TOKEN
// =========================================================
function listenExamsAndSessions() {
    if (unsubExams) unsubExams();
    if (unsubSessions) unsubSessions();

    unsubExams = onSnapshot(collection(db, "ujian"), (snap) => {
        examsCache = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        examsCache.sort((a, b) => a.idUjian.localeCompare(b.idUjian));
        renderExamTable();
        populateRekapFilters();
    });

    unsubSessions = onSnapshot(collection(db, "sesi_ujian"), (snap) => {
        sessionsCache = {};
        snap.docs.forEach(d => {
            sessionsCache[d.id] = d.data();
        });
        renderExamTable();
    });
}

setInterval(() => {
    renderExamTable();
}, 1000);

btnRefreshExams?.addEventListener("click", () => {
    renderExamTable();
});

btnUploadJson?.addEventListener("click", () => {
    jsonFileInput.click();
});

jsonFileInput?.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    jsonUploadStatus.textContent = "Membaca file...";
    jsonUploadStatus.style.color = "#1c7ed6";

    try {
        const text = await file.text();
        let parsed;
        try {
            parsed = JSON.parse(text);
        } catch (err) {
            jsonUploadStatus.textContent = "Gagal: File bukan JSON yang valid.";
            jsonUploadStatus.style.color = "#dc2626";
            showModal("JSON Tidak Valid", "File yang dipilih tidak dapat di-parse sebagai JSON.");
            return;
        }

        const validation = validateExamJson(parsed);
        if (!validation.valid) {
            jsonUploadStatus.textContent = "Validasi gagal.";
            jsonUploadStatus.style.color = "#dc2626";
            showModal("Validasi Gagal", validation.errors.join("\n"));
            return;
        }

        const idUjian = String(parsed.idUjian).trim();
        const existingRef = doc(db, "ujian", idUjian);
        const existingSnap = await getDoc(existingRef);
        if (existingSnap.exists()) {
            jsonUploadStatus.textContent = `ID "${idUjian}" sudah terpakai!`;
            jsonUploadStatus.style.color = "#dc2626";
            showModal(
                "ID Ujian Sudah Terpakai",
                `ID Ujian "${idUjian}" sudah ada di database. Silakan edit JSON Anda atau hapus ujian lama terlebih dahulu.`
            );
            return;
        }

        const { examDoc, answerKeyDoc } = splitExamForFirestore(parsed);

        await setDoc(doc(db, "ujian", idUjian), {
            ...examDoc,
            isOpen: false,
            createdAt: serverTimestamp()
        });

        await setDoc(doc(db, "kunci_jawaban", idUjian), answerKeyDoc);

        await setDoc(doc(db, "sesi_ujian", idUjian), {
            idUjian,
            token: null,
            expiredAt: null,
            generatedBy: currentAdmin?.nama || "Admin",
            updatedAt: Date.now()
        });

        jsonUploadStatus.textContent = `Berhasil upload ujian "${idUjian}".`;
        jsonUploadStatus.style.color = "#198754";
    } catch (err) {
        console.error(err);
        jsonUploadStatus.textContent = "Gagal upload: " + err.message;
        jsonUploadStatus.style.color = "#dc2626";
        showModal("Gagal Upload", err.message);
    } finally {
        jsonFileInput.value = "";
    }
});

function formatTimeLeft(expiredAt) {
    if (!expiredAt) return "-";
    const diff = Number(expiredAt) - Date.now();
    if (diff <= 0) return "Kadaluarsa";
    const mins = Math.floor(diff / 60000);
    const secs = Math.floor((diff % 60000) / 1000);
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function renderExamTable() {
    if (!adminExamTableBody) return;

    if (examsCache.length === 0) {
        adminExamTableBody.innerHTML = `<tr><td colspan="9" class="text-center">Belum ada ujian yang diupload.</td></tr>`;
        return;
    }

    adminExamTableBody.innerHTML = examsCache.map(exam => {
        const sesi = sessionsCache[exam.idUjian] || {};
        const isOpen = exam.isOpen === true;
        const tokenAktif = sesi.token && sesi.expiredAt && sesi.expiredAt > Date.now();
        const sisaToken = tokenAktif ? formatTimeLeft(sesi.expiredAt) : "Tidak Aktif";
        const tokenText = tokenAktif ? `${sesi.token} (${sisaToken})` : "-";

        return `
            <tr>
                <td><strong>${exam.idUjian}</strong></td>
                <td>${exam.namaMapel}</td>
                <td>${exam.kelas}</td>
                <td>${exam.tanggalUjian}<br><small>${exam.jamUjian}</small></td>
                <td>${exam.durasiMenit} Menit</td>
                <td>${exam.totalSoal || exam.soal?.length || 0}</td>
                <td>
                    <span class="status-pill ${isOpen ? "status-open" : "status-closed"}">
                        ${isOpen ? "BUKA" : "TUTUP"}
                    </span>
                </td>
                <td>
                    <strong style="letter-spacing:1px; color:${tokenAktif ? "#0b4f9c" : "#94a3b8"}">
                        ${tokenText}
                    </strong>
                </td>
                <td>
                    <div class="exam-actions">
                        <button class="btn btn-sm icon-btn ${isOpen ? "btn-danger" : "btn-success"}"
                                data-action="toggle-open"
                                data-id="${exam.idUjian}"
                                data-tooltip="${isOpen ? "Tutup Ujian" : "Buka Ujian"}">
                            <i class="fa-solid ${isOpen ? "fa-lock" : "fa-lock-open"}"></i>
                        </button>

                        <button class="btn btn-sm icon-btn btn-primary"
                                data-action="gen-token"
                                data-id="${exam.idUjian}"
                                data-tooltip="Generate Token">
                            <i class="fa-solid fa-key"></i>
                        </button>

                        <button class="btn btn-sm icon-btn btn-outline"
                                data-action="download-json"
                                data-id="${exam.idUjian}"
                                data-tooltip="Download JSON">
                            <i class="fa-solid fa-download"></i>
                        </button>

                        <button class="btn btn-sm icon-btn btn-danger"
                                data-action="delete-exam"
                                data-id="${exam.idUjian}"
                                data-tooltip="Hapus Ujian">
                            <i class="fa-solid fa-trash"></i>
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).join("");
}

adminExamTableBody?.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;

    const action = btn.getAttribute("data-action");
    const idUjian = btn.getAttribute("data-id");
    const exam = examsCache.find(x => x.idUjian === idUjian);
    if (!exam) return;

    if (action === "toggle-open") {
        const newState = !(exam.isOpen === true);
        try {
            await updateDoc(doc(db, "ujian", idUjian), { isOpen: newState });
        } catch (err) {
            showModal("Gagal", err.message);
        }
    }

    if (action === "gen-token") {
        const token = generateSixDigitToken();
        const expiredAt = Date.now() + 10 * 60 * 1000;
        try {
            await setDoc(doc(db, "sesi_ujian", idUjian), {
                idUjian,
                token,
                expiredAt,
                generatedBy: currentAdmin?.nama || "Admin",
                updatedAt: Date.now()
            }, { merge: true });
            showModal("Token Digenerate", `Token ujian "${idUjian}" adalah: ${token} (berlaku 10 menit).`);
        } catch (err) {
            showModal("Gagal Generate Token", err.message);
        }
    }

    if (action === "download-json") {
        try {
            const kunciSnap = await getDoc(doc(db, "kunci_jawaban", idUjian));
            if (!kunciSnap.exists()) {
                showModal("Gagal", "Kunci jawaban tidak ditemukan.");
                return;
            }
            const reconstructed = reconstructExamJson(exam, kunciSnap.data());
            downloadJsonFile(`${idUjian}.json`, reconstructed);
        } catch (err) {
            showModal("Gagal Download", err.message);
        }
    }

    if (action === "delete-exam") {
        const yakin = confirm(`Hapus ujian "${idUjian}" beserta kunci jawaban & sesinya? Tindakan ini tidak bisa dibatalkan.`);
        if (!yakin) return;

        try {
            await deleteDoc(doc(db, "ujian", idUjian));
            await deleteDoc(doc(db, "kunci_jawaban", idUjian));
            await deleteDoc(doc(db, "sesi_ujian", idUjian));
            showModal("Terhapus", `Ujian "${idUjian}" telah dihapus.`);
        } catch (err) {
            showModal("Gagal Hapus", err.message);
        }
    }
});

// =========================================================
// TAB 2: DATA SANTRI (CSV + MANUAL + EDIT)
// =========================================================
btnUploadCsv?.addEventListener("click", () => {
    csvFileInput.click();
});

btnAddSantri?.addEventListener("click", () => {
    santriModalTitle.textContent = "Tambah Santri";
    santriEditUid.value = "";
    santriForm.reset();
    santriNisn.disabled = false;
    santriNismGroup.classList.remove("hidden");
    santriNism.required = true;
    santriAktif.value = "true";
    santriFormModal.classList.remove("hidden");
});

btnCancelSantriForm?.addEventListener("click", () => {
    santriFormModal.classList.add("hidden");
});

santriForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const editUid = santriEditUid.value.trim();
    const nama = santriNama.value.trim();
    const nisn = santriNisn.value.trim();
    const nism = santriNism.value.trim();
    const kelas = santriKelas.value.trim();
    const aktif = santriAktif.value === "true";

    if (!nama || !nisn || !kelas) {
        showModal("Data Belum Lengkap", "Nama, NISN, dan Kelas wajib diisi.");
        return;
    }

    btnSaveSantriForm.disabled = true;
    btnSaveSantriForm.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Menyimpan...`;

    try {
        if (!editUid) {
            // Tambah Santri Baru
            if (!nism) {
                showModal("Data Belum Lengkap", "NISM (password) wajib diisi untuk santri baru.");
                return;
            }
            const email = nisnToEmail(nisn);
            const password = formatNismPassword(nism);

            const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
            const uid = cred.user.uid;

            await setDoc(doc(db, "users", uid), {
                uid,
                nama,
                nisn: String(nisn),
                kelas: String(kelas),
                role: "santri",
                aktif,
                createdAt: serverTimestamp()
            });

            await secondarySignOut(secondaryAuth);
            showModal("Berhasil", `Akun santri "${nama}" berhasil dibuat.`);
            loadSantriList();
        } else {
            // Edit Santri (hanya field profil & status)
            await updateDoc(doc(db, "users", editUid), {
                nama,
                kelas: String(kelas),
                aktif
            });
            showModal("Berhasil", `Data santri "${nama}" berhasil diperbarui.`);
            loadSantriList();
        }
        santriFormModal.classList.add("hidden");
    } catch (err) {
        try { await secondarySignOut(secondaryAuth); } catch (_) {}
        console.error(err);
        let msg = err.message;
        if (err.code === "auth/email-already-in-use") {
            msg = `NISN ${nisn} sudah terdaftar.`;
        }
        showModal("Gagal Menyimpan", msg);
    } finally {
        btnSaveSantriForm.disabled = false;
        btnSaveSantriForm.innerHTML = `Simpan`;
    }
});

csvFileInput?.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    csvUploadStatus.textContent = "Memproses CSV...";
    csvUploadStatus.style.color = "#1c7ed6";

    try {
        const text = await file.text();
        const parsed = parseSantriCsv(text);

        if (!parsed.valid) {
            csvUploadStatus.textContent = "Format CSV tidak valid.";
            csvUploadStatus.style.color = "#dc2626";
            showModal("CSV Tidak Valid", parsed.error);
            return;
        }

        let sukses = 0;
        let gagal = 0;
        const errorLog = [];

        for (const row of parsed.rows) {
            if (row.error) {
                gagal++;
                errorLog.push(`Baris ${row.line}: ${row.error}`);
                continue;
            }

            const email = nisnToEmail(row.nisn);
            const password = formatNismPassword(row.nism);

            try {
                const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
                const uid = cred.user.uid;

                await setDoc(doc(db, "users", uid), {
                    uid,
                    nama: row.nama,
                    nisn: String(row.nisn),
                    kelas: String(row.kelas),
                    role: "santri",
                    aktif: true,
                    createdAt: serverTimestamp()
                });

                await secondarySignOut(secondaryAuth);
                sukses++;
            } catch (err) {
                try { await secondarySignOut(secondaryAuth); } catch (_) {}
                gagal++;
                let msg = err.message;
                if (err.code === "auth/email-already-in-use") {
                    msg = `NISN ${row.nisn} sudah terdaftar`;
                }
                errorLog.push(`Baris ${row.line} (${row.nisn}): ${msg}`);
            }
        }

        csvUploadStatus.textContent = `Selesai: ${sukses} sukses, ${gagal} gagal.`;
        csvUploadStatus.style.color = gagal > 0 ? "#b45309" : "#198754";

        if (errorLog.length > 0) {
            showModal("Laporan Upload CSV", `Sukses: ${sukses}\nGagal: ${gagal}\n\nDetail gagal:\n${errorLog.slice(0, 15).join("\n")}`);
        } else {
            showModal("Upload CSV Berhasil", `Semua ${sukses} akun santri berhasil dibuat.`);
        }

        loadSantriList();
    } catch (err) {
        console.error(err);
        csvUploadStatus.textContent = "Gagal: " + err.message;
        csvUploadStatus.style.color = "#dc2626";
    } finally {
        csvFileInput.value = "";
    }
});

btnRefreshSantri?.addEventListener("click", () => {
    loadSantriList();
});

async function loadSantriList() {
    if (!adminSantriTableBody) return;
    adminSantriTableBody.innerHTML = `<tr><td colspan="6" class="text-center">Memuat data...</td></tr>`;

    try {
        const q = query(collection(db, "users"), where("role", "==", "santri"));
        const snap = await getDocs(q);
        santriCache = snap.docs.map(d => ({ uid: d.id, ...d.data() }));
        santriCache.sort((a, b) => String(a.kelas).localeCompare(String(b.kelas)) || String(a.nama).localeCompare(String(b.nama)));

        if (santriCache.length === 0) {
            adminSantriTableBody.innerHTML = `<tr><td colspan="6" class="text-center">Belum ada santri terdaftar.</td></tr>`;
            return;
        }

        adminSantriTableBody.innerHTML = santriCache.map((s, idx) => `
            <tr>
                <td>${idx + 1}</td>
                <td>${s.nama || "-"}</td>
                <td>${s.nisn || "-"}</td>
                <td>${s.kelas || "-"}</td>
                <td>
                    <span class="status-pill ${s.aktif !== false ? "status-open" : "status-closed"}">
                        ${s.aktif !== false ? "AKTIF" : "NONAKTIF"}
                    </span>
                </td>
                <td>
                    <div class="exam-actions">
                        <button class="btn btn-sm icon-btn btn-primary"
                                data-action="edit-santri"
                                data-uid="${s.uid}"
                                data-tooltip="Edit Santri">
                            <i class="fa-solid fa-pen"></i>
                        </button>
                        <button class="btn btn-sm icon-btn ${s.aktif !== false ? "btn-danger" : "btn-success"}"
                                data-action="toggle-santri"
                                data-uid="${s.uid}"
                                data-tooltip="${s.aktif !== false ? "Nonaktifkan" : "Aktifkan"}">
                            <i class="fa-solid ${s.aktif !== false ? "fa-user-slash" : "fa-user-check"}"></i>
                        </button>
                    </div>
                </td>
            </tr>
        `).join("");
        populateRekapFilters();
    } catch (err) {
        console.error(err);
        adminSantriTableBody.innerHTML = `<tr><td colspan="6" class="text-center">Gagal memuat data santri.</td></tr>`;
    }
}

adminSantriTableBody?.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;

    const action = btn.getAttribute("data-action");
    const uid = btn.getAttribute("data-uid");
    const s = santriCache.find(x => x.uid === uid);
    if (!s) return;

    if (action === "edit-santri") {
        santriModalTitle.textContent = "Edit Santri";
        santriEditUid.value = s.uid;
        santriNama.value = s.nama || "";
        santriNisn.value = s.nisn || "";
        santriNisn.disabled = true; // NISN terkait email login, tidak diubah di sini
        santriNismGroup.classList.add("hidden");
        santriNism.required = false;
        santriKelas.value = s.kelas || "";
        santriAktif.value = s.aktif !== false ? "true" : "false";
        santriFormModal.classList.remove("hidden");
    }

    if (action === "toggle-santri") {
        const newAktif = !(s.aktif !== false);
        try {
            await updateDoc(doc(db, "users", uid), { aktif: newAktif });
            loadSantriList();
        } catch (err) {
            showModal("Gagal", err.message);
        }
    }
});

// =========================================================
// TAB 3: DATA PROKTOR (MANUAL + EDIT)
// =========================================================
btnRefreshProktor?.addEventListener("click", () => {
    loadProktorList();
});

btnAddProktor?.addEventListener("click", () => {
    proktorModalTitle.textContent = "Tambah Proktor";
    proktorEditUid.value = "";
    proktorForm.reset();
    proktorEmail.disabled = false;
    proktorPasswordGroup.classList.remove("hidden");
    proktorPassword.required = true;
    proktorAktif.value = "true";
    proktorFormModal.classList.remove("hidden");
});

btnCancelProktorForm?.addEventListener("click", () => {
    proktorFormModal.classList.add("hidden");
});

proktorForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const editUid = proktorEditUid.value.trim();
    const nama = proktorNama.value.trim();
    const email = proktorEmail.value.trim();
    const password = proktorPassword.value.trim();
    const aktif = proktorAktif.value === "true";

    if (!nama) {
        showModal("Data Belum Lengkap", "Nama wajib diisi.");
        return;
    }

    btnSaveProktorForm.disabled = true;
    btnSaveProktorForm.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Menyimpan...`;

    try {
        if (!editUid) {
            if (!email || !password) {
                showModal("Data Belum Lengkap", "Email dan Password wajib diisi.");
                return;
            }
            if (password.length < 6) {
                showModal("Password Terlalu Pendek", "Password Firebase minimal 6 karakter.");
                return;
            }

            const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
            const uid = cred.user.uid;

            await setDoc(doc(db, "users", uid), {
                uid,
                nama,
                email,
                role: "proktor",
                aktif,
                createdAt: serverTimestamp()
            });

            await secondarySignOut(secondaryAuth);
            showModal("Berhasil", `Akun proktor "${nama}" berhasil dibuat.`);
            loadProktorList();
        } else {
            await updateDoc(doc(db, "users", editUid), {
                nama,
                aktif
            });
            showModal("Berhasil", `Data proktor "${nama}" berhasil diperbarui.`);
            loadProktorList();
        }
        proktorFormModal.classList.add("hidden");
    } catch (err) {
        try { await secondarySignOut(secondaryAuth); } catch (_) {}
        console.error(err);
        let msg = err.message;
        if (err.code === "auth/email-already-in-use") {
            msg = "Email sudah terdaftar.";
        }
        showModal("Gagal Menyimpan", msg);
    } finally {
        btnSaveProktorForm.disabled = false;
        btnSaveProktorForm.innerHTML = `Simpan`;
    }
});

async function loadProktorList() {
    if (!adminProktorTableBody) return;
    adminProktorTableBody.innerHTML = `<tr><td colspan="5" class="text-center">Memuat data...</td></tr>`;

    try {
        const q = query(collection(db, "users"), where("role", "==", "proktor"));
        const snap = await getDocs(q);
        proktorCache = snap.docs.map(d => ({ uid: d.id, ...d.data() }));
        proktorCache.sort((a, b) => String(a.nama).localeCompare(String(b.nama)));

        if (proktorCache.length === 0) {
            adminProktorTableBody.innerHTML = `<tr><td colspan="5" class="text-center">Belum ada proktor terdaftar.</td></tr>`;
            return;
        }

        adminProktorTableBody.innerHTML = proktorCache.map((p, idx) => `
            <tr>
                <td>${idx + 1}</td>
                <td>${p.nama || "-"}</td>
                <td>${p.email || "-"}</td>
                <td>
                    <span class="status-pill ${p.aktif !== false ? "status-open" : "status-closed"}">
                        ${p.aktif !== false ? "AKTIF" : "NONAKTIF"}
                    </span>
                </td>
                <td>
                    <div class="exam-actions">
                        <button class="btn btn-sm icon-btn btn-primary"
                                data-action="edit-proktor"
                                data-uid="${p.uid}"
                                data-tooltip="Edit Proktor">
                            <i class="fa-solid fa-pen"></i>
                        </button>
                        <button class="btn btn-sm icon-btn ${p.aktif !== false ? "btn-danger" : "btn-success"}"
                                data-action="toggle-proktor"
                                data-uid="${p.uid}"
                                data-tooltip="${p.aktif !== false ? "Nonaktifkan" : "Aktifkan"}">
                            <i class="fa-solid ${p.aktif !== false ? "fa-user-slash" : "fa-user-check"}"></i>
                        </button>
                    </div>
                </td>
            </tr>
        `).join("");
    } catch (err) {
        console.error(err);
        adminProktorTableBody.innerHTML = `<tr><td colspan="5" class="text-center">Gagal memuat data proktor.</td></tr>`;
    }
}

adminProktorTableBody?.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;

    const action = btn.getAttribute("data-action");
    const uid = btn.getAttribute("data-uid");
    const p = proktorCache.find(x => x.uid === uid);
    if (!p) return;

    if (action === "edit-proktor") {
        proktorModalTitle.textContent = "Edit Proktor";
        proktorEditUid.value = p.uid;
        proktorNama.value = p.nama || "";
        proktorEmail.value = p.email || "";
        proktorEmail.disabled = true; // Email terkait Auth, tidak diubah di sini
        proktorPasswordGroup.classList.add("hidden");
        proktorPassword.required = false;
        proktorAktif.value = p.aktif !== false ? "true" : "false";
        proktorFormModal.classList.remove("hidden");
    }

    if (action === "toggle-proktor") {
        const newAktif = !(p.aktif !== false);
        try {
            await updateDoc(doc(db, "users", uid), { aktif: newAktif });
            loadProktorList();
        } catch (err) {
            showModal("Gagal", err.message);
        }
    }
});

// =========================================================
// TAB 4: REKAP NILAI & EXPORT CSV
// =========================================================
function populateRekapFilters() {
    if (!filterRekapUjian) return;

    const currentVal = filterRekapUjian.value;
    const options = [`<option value="">Semua Ujian</option>`]
        .concat(examsCache.map(e => `<option value="${e.idUjian}">${e.namaMapel} - Kelas ${e.kelas} (${e.idUjian})</option>`));

    filterRekapUjian.innerHTML = options.join("");
    if (currentVal && examsCache.some(e => e.idUjian === currentVal)) {
        filterRekapUjian.value = currentVal;
    }

    if (filterRekapKelas) {
        const curKelas = filterRekapKelas.value;
        const kelasSet = new Set();
        examsCache.forEach(e => { if (e.kelas) kelasSet.add(String(e.kelas)); });
        santriCache.forEach(s => { if (s.kelas) kelasSet.add(String(s.kelas)); });

        const kelasArr = Array.from(kelasSet).sort();
        filterRekapKelas.innerHTML = `<option value="">Semua Kelas</option>` +
            kelasArr.map(k => `<option value="${k}">Kelas ${k}</option>`).join("");

        if (curKelas && kelasArr.includes(curKelas)) {
            filterRekapKelas.value = curKelas;
        }
    }
}

function listenRekapData() {
    onSnapshot(collection(db, "nilai_ujian"), (snap) => {
        nilaiCache = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        renderRekapTable();
    });
}

filterRekapUjian?.addEventListener("change", renderRekapTable);
filterRekapKelas?.addEventListener("change", renderRekapTable);

btnResetFilter?.addEventListener("click", () => {
    if (filterRekapUjian) filterRekapUjian.value = "";
    if (filterRekapKelas) filterRekapKelas.value = "";
    renderRekapTable();
});

function getFilteredRekap() {
    const fUjian = filterRekapUjian?.value || "";
    const fKelas = filterRekapKelas?.value || "";

    return nilaiCache.filter(row => {
        const matchUjian = !fUjian || row.idUjian === fUjian;
        const matchKelas = !fKelas || String(row.kelas) === String(fKelas);
        return matchUjian && matchKelas;
    });
}

function renderRekapTable() {
    if (!adminRekapTableBody) return;

    const rows = getFilteredRekap();

    if (rows.length === 0) {
        adminRekapTableBody.innerHTML = `<tr><td colspan="9" class="text-center">Belum ada nilai yang digenerate Proktor.</td></tr>`;
        return;
    }

    adminRekapTableBody.innerHTML = rows.map((r, idx) => `
        <tr>
            <td>${idx + 1}</td>
            <td>${r.nama || "-"}</td>
            <td>${r.nisn || "-"}</td>
            <td>${r.kelas || "-"}</td>
            <td>${r.namaMapel || r.idUjian}</td>
            <td><span class="status-pill status-selesai">SELESAI</span></td>
            <td><strong>${r.skor ?? "-"}</strong></td>
            <td>${r.benar ?? 0} / ${r.salah ?? 0} / ${r.kosong ?? 0}</td>
            <td>${r.pelanggaran ?? 0}</td>
        </tr>
    `).join("");
}

btnExportRekapCsv?.addEventListener("click", () => {
    const rows = getFilteredRekap();
    if (rows.length === 0) {
        showModal("Tidak Ada Data", "Tidak ada data nilai untuk diexport.");
        return;
    }

    const headers = [
        "No", "Nama Santri", "NISN", "Kelas", "ID Ujian", "Mapel",
        "Skor", "Benar", "Salah", "Kosong", "Total Soal", "Pelanggaran"
    ];

    const csvRows = rows.map((r, idx) => [
        idx + 1,
        r.nama || "",
        r.nisn || "",
        r.kelas || "",
        r.idUjian || "",
        r.namaMapel || "",
        r.skor ?? 0,
        r.benar ?? 0,
        r.salah ?? 0,
        r.kosong ?? 0,
        r.totalSoal ?? 0,
        r.pelanggaran ?? 0
    ]);

    downloadCsvFile("rekap_nilai_cbt.csv", headers, csvRows);
});
