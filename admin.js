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
    orderBy,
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
let nilaiCache = [];
let unsubExams = null;
let unsubSessions = null;

const adminHeaderName = document.getElementById("adminHeaderName");
const panelTabs = document.querySelectorAll(".panel-tab");
const tabAdminUjian = document.getElementById("tabAdminUjian");
const tabAdminSantri = document.getElementById("tabAdminSantri");
const tabAdminRekap = document.getElementById("tabAdminRekap");

const jsonFileInput = document.getElementById("jsonFileInput");
const btnUploadJson = document.getElementById("btnUploadJson");
const jsonUploadStatus = document.getElementById("jsonUploadStatus");
const btnRefreshExams = document.getElementById("btnRefreshExams");
const adminExamTableBody = document.getElementById("adminExamTableBody");

const csvFileInput = document.getElementById("csvFileInput");
const btnUploadCsv = document.getElementById("btnUploadCsv");
const csvUploadStatus = document.getElementById("csvUploadStatus");
const btnRefreshSantri = document.getElementById("btnRefreshSantri");
const adminSantriTableBody = document.getElementById("adminSantriTableBody");

const filterRekapUjian = document.getElementById("filterRekapUjian");
const filterRekapKelas = document.getElementById("filterRekapKelas");
const adminRekapTableBody = document.getElementById("adminRekapTableBody");
const btnExportRekapCsv = document.getElementById("btnExportRekapCsv");

// Modal Global
const globalModal = document.getElementById("globalModal");
const modalTitle = document.getElementById("modalTitle");
const modalMessage = document.getElementById("modalMessage");
const modalOkBtn = document.getElementById("modalOkBtn");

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
    listenRekapData();
}).catch(() => {
    // Sudah di-redirect oleh auth.js
});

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

    // Dengarkan koleksi ujian
    unsubExams = onSnapshot(collection(db, "ujian"), (snap) => {
        examsCache = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        examsCache.sort((a, b) => a.idUjian.localeCompare(b.idUjian));
        renderExamTable();
        populateRekapFilters();
    });

    // Dengarkan koleksi sesi_ujian (token realtime)
    unsubSessions = onSnapshot(collection(db, "sesi_ujian"), (snap) => {
        sessionsCache = {};
        snap.docs.forEach(d => {
            sessionsCache[d.id] = d.data();
        });
        renderExamTable();
    });
}

// Update countdown token tiap detik
setInterval(() => {
    renderExamTable();
}, 1000);

btnRefreshExams?.addEventListener("click", () => {
    renderExamTable();
});

// Upload JSON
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

        // Cek apakah ID sudah terpakai
        const existingRef = doc(db, "ujian", idUjian);
        const existingSnap = await getDoc(existingRef);
        if (existingSnap.exists()) {
            jsonUploadStatus.textContent = `ID "${idUjian}" sudah terpakai!`;
            jsonUploadStatus.style.color = "#dc2626";
            showModal(
                "ID Ujian Sudah Terpakai",
                `ID Ujian "${idUjian}" sudah ada di database. Silakan edit JSON Anda (gunakan ID lain) atau hapus ujian lama terlebih dahulu.`
            );
            return;
        }

        const { examDoc, answerKeyDoc } = splitExamForFirestore(parsed);

        // Simpan 3 dokumen: ujian, kunci_jawaban, sesi_ujian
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
                                data-tooltip="${isOpen ? "Tutup Ujian" : "Buka Ujian"}"
                                title="${isOpen ? "Tutup Ujian" : "Buka Ujian"}">
                            <i class="fa-solid ${isOpen ? "fa-lock" : "fa-lock-open"}"></i>
                        </button>

                        <button class="btn btn-sm icon-btn btn-primary"
                                data-action="gen-token"
                                data-id="${exam.idUjian}"
                                data-tooltip="Generate Token"
                                title="Generate Token">
                            <i class="fa-solid fa-key"></i>
                        </button>

                        <button class="btn btn-sm icon-btn btn-outline"
                                data-action="download-json"
                                data-id="${exam.idUjian}"
                                data-tooltip="Download JSON"
                                title="Download JSON">
                            <i class="fa-solid fa-download"></i>
                        </button>

                        <button class="btn btn-sm icon-btn btn-danger"
                                data-action="delete-exam"
                                data-id="${exam.idUjian}"
                                data-tooltip="Hapus Ujian"
                                title="Hapus Ujian">
                            <i class="fa-solid fa-trash"></i>
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).join("");
}

// Delegasi klik tombol aksi di tabel ujian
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
        const expiredAt = Date.now() + 10 * 60 * 1000; // 10 menit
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
// TAB 2: DATA SANTRI (CSV)
// =========================================================
btnUploadCsv?.addEventListener("click", () => {
    csvFileInput.click();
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
                // Buat akun di secondaryAuth agar sesi Admin tetap aktif
                const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
                const uid = cred.user.uid;

                // Simpan profil di Firestore users/{uid}
                await setDoc(doc(db, "users", uid), {
                    uid,
                    nama: row.nama,
                    nisn: String(row.nisn),
                    kelas: String(row.kelas),
                    role: "santri",
                    aktif: true,
                    createdAt: serverTimestamp()
                });

                // Sign out dari secondaryAuth supaya bersih untuk baris berikutnya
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
    adminSantriTableBody.innerHTML = `<tr><td colspan="5" class="text-center">Memuat data...</td></tr>`;

    try {
        const q = query(collection(db, "users"), where("role", "==", "santri"));
        const snap = await getDocs(q);
        santriCache = snap.docs.map(d => ({ uid: d.id, ...d.data() }));
        santriCache.sort((a, b) => String(a.kelas).localeCompare(String(b.kelas)) || String(a.nama).localeCompare(String(b.nama)));

        if (santriCache.length === 0) {
            adminSantriTableBody.innerHTML = `<tr><td colspan="5" class="text-center">Belum ada santri terdaftar.</td></tr>`;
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
            </tr>
        `).join("");
    } catch (err) {
        console.error(err);
        adminSantriTableBody.innerHTML = `<tr><td colspan="5" class="text-center">Gagal memuat data santri.</td></tr>`;
    }
}

// =========================================================
// TAB 3: REKAP NILAI & EXPORT CSV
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

    // Populate kelas filter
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