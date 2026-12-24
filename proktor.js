import { db } from "./firebase-config.js";
import { requireRole } from "./auth.js";
import {
    collection,
    doc,
    getDoc,
    getDocs,
    query,
    where,
    onSnapshot,
    setDoc,
    deleteDoc
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { calculateScore } from "./soal.js";

// =========================================================
// STATE & ELEMEN DOM
// =========================================================
let currentProktor = null;
let allExams = [];
let selectedExamId = "";
let selectedExamData = null;
let santriKelasList = [];
let hasilMap = {};
let nilaiMap = {};
let activeToken = null;

let unsubSesi = null;
let unsubHasil = null;
let unsubNilai = null;

const proktorHeaderName = document.getElementById("proktorHeaderName");
const proktorSelectExam = document.getElementById("proktorSelectExam");
const proktorExamStatus = document.getElementById("proktorExamStatus");
const proktorExamMapel = document.getElementById("proktorExamMapel");
const proktorExamKelas = document.getElementById("proktorExamKelas");

const proktorTokenBox = document.getElementById("proktorTokenBox");
const proktorTokenEmpty = document.getElementById("proktorTokenEmpty");
const proktorTokenDisplay = document.getElementById("proktorTokenDisplay");
const proktorTokenCountdown = document.getElementById("proktorTokenCountdown");

const proktorMonitorBody = document.getElementById("proktorMonitorBody");
const monTotalSantri = document.getElementById("monTotalSantri");
const monMengerjakan = document.getElementById("monMengerjakan");
const monSelesai = document.getElementById("monSelesai");

const proktorFilterKelasNilai = document.getElementById("proktorFilterKelasNilai");
const btnGenerateNilaiMassal = document.getElementById("btnGenerateNilaiMassal");
const proktorGenerateStatus = document.getElementById("proktorGenerateStatus");

const globalModal = document.getElementById("globalModal");
const modalTitle = document.getElementById("modalTitle");
const modalMessage = document.getElementById("modalMessage");
const modalOkBtn = document.getElementById("modalOkBtn");
const modalCancelBtn = document.getElementById("modalCancelBtn");

function showModal(title, message, showCancel = false) {
    modalTitle.textContent = title;
    modalMessage.textContent = message;
    if (modalCancelBtn) modalCancelBtn.classList.toggle("hidden", !showCancel);
    globalModal.classList.remove("hidden");
}

function closeModal() {
    globalModal.classList.add("hidden");
}

modalOkBtn?.addEventListener("click", closeModal);
modalCancelBtn?.addEventListener("click", closeModal);

// =========================================================
// INISIALISASI & GUARD
// =========================================================
requireRole("proktor").then(({ profile }) => {
    currentProktor = profile;
    if (proktorHeaderName) {
        proktorHeaderName.textContent = profile.nama || "Proktor";
    }
    loadExamOptions();
}).catch(() => {});

// =========================================================
// LOAD DAFTAR UJIAN
// =========================================================
async function loadExamOptions() {
    try {
        const snap = await getDocs(collection(db, "ujian"));
        allExams = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        allExams.sort((a, b) => a.idUjian.localeCompare(b.idUjian));

        proktorSelectExam.innerHTML = `<option value="">-- Pilih Ujian --</option>` +
            allExams.map(e => `<option value="${e.idUjian}">${e.namaMapel} - Kelas ${e.kelas} (${e.idUjian})</option>`).join("");
    } catch (err) {
        console.error(err);
        showModal("Gagal Memuat Ujian", err.message);
    }
}

proktorSelectExam?.addEventListener("change", async () => {
    selectedExamId = proktorSelectExam.value;
    cleanupListeners();

    if (!selectedExamId) {
        selectedExamData = null;
        renderMonitor();
        updateTokenBox(null);
        return;
    }

    selectedExamData = allExams.find(e => e.idUjian === selectedExamId) || null;
    if (!selectedExamData) return;

    proktorExamStatus.textContent = selectedExamData.isOpen ? "BUKA" : "TUTUP";
    proktorExamMapel.textContent = selectedExamData.namaMapel;
    proktorExamKelas.textContent = selectedExamData.kelas;

    // Populate filter kelas untuk generate nilai
    proktorFilterKelasNilai.innerHTML = `<option value="">Semua Kelas</option>` +
        `<option value="${selectedExamData.kelas}" selected>Kelas ${selectedExamData.kelas}</option>`;

    await loadSantriKelas(selectedExamData.kelas);
    listenSesi(selectedExamId);
    listenHasil(selectedExamId);
    listenNilai(selectedExamId);
});

function cleanupListeners() {
    if (unsubSesi) { unsubSesi(); unsubSesi = null; }
    if (unsubHasil) { unsubHasil(); unsubHasil = null; }
    if (unsubNilai) { unsubNilai(); unsubNilai = null; }
    hasilMap = {};
    nilaiMap = {};
    activeToken = null;
}

async function loadSantriKelas(kelas) {
    const q = query(
        collection(db, "users"),
        where("role", "==", "santri"),
        where("kelas", "==", String(kelas))
    );
    const snap = await getDocs(q);
    santriKelasList = snap.docs.map(d => ({ uid: d.id, ...d.data() }));
    santriKelasList.sort((a, b) => String(a.nama).localeCompare(String(b.nama)));
}

// =========================================================
// LISTENER REAL-TIME: SESI TOKEN, HASIL, NILAI
// =========================================================
function listenSesi(idUjian) {
    unsubSesi = onSnapshot(doc(db, "sesi_ujian", idUjian), (snap) => {
        if (!snap.exists()) {
            updateTokenBox(null);
            return;
        }
        const data = snap.data();
        const isValid = data.token && data.expiredAt && Number(data.expiredAt) > Date.now();
        activeToken = isValid ? data : null;
        updateTokenBox(activeToken);
    });
}

function updateTokenBox(sesi) {
    if (!proktorTokenBox || !proktorTokenEmpty) return;

    if (sesi && sesi.token) {
        proktorTokenBox.classList.remove("hidden");
        proktorTokenEmpty.classList.add("hidden");
        proktorTokenDisplay.value = sesi.token;
        updateCountdownText(sesi.expiredAt);
    } else {
        proktorTokenBox.classList.add("hidden");
        proktorTokenEmpty.classList.remove("hidden");
    }
}

function updateCountdownText(expiredAt) {
    if (!proktorTokenCountdown) return;
    if (!expiredAt) {
        proktorTokenCountdown.textContent = "00:00";
        return;
    }
    const diff = Number(expiredAt) - Date.now();
    if (diff <= 0) {
        proktorTokenCountdown.textContent = "Kadaluarsa";
        proktorTokenBox?.classList.add("hidden");
        proktorTokenEmpty?.classList.remove("hidden");
        return;
    }
    const mins = Math.floor(diff / 60000);
    const secs = Math.floor((diff % 60000) / 1000);
    proktorTokenCountdown.textContent =
        `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

// Update hitung mundur token setiap detik
setInterval(() => {
    if (activeToken && activeToken.expiredAt) {
        if (Number(activeToken.expiredAt) <= Date.now()) {
            activeToken = null;
            updateTokenBox(null);
        } else {
            updateCountdownText(activeToken.expiredAt);
        }
    }
}, 1000);

function listenHasil(idUjian) {
    const q = query(collection(db, "hasil_ujian"), where("idUjian", "==", idUjian));
    unsubHasil = onSnapshot(q, (snap) => {
        hasilMap = {};
        snap.docs.forEach(d => {
            const data = d.data();
            if (data.santriUid) {
                hasilMap[data.santriUid] = { docId: d.id, ...data };
            }
        });
        renderMonitor();
    });
}

function listenNilai(idUjian) {
    const q = query(collection(db, "nilai_ujian"), where("idUjian", "==", idUjian));
    unsubNilai = onSnapshot(q, (snap) => {
        nilaiMap = {};
        snap.docs.forEach(d => {
            const data = d.data();
            if (data.santriUid) {
                nilaiMap[data.santriUid] = { docId: d.id, ...data };
            }
        });
        renderMonitor();
    });
}

// =========================================================
// RENDER TABEL MONITOR
// =========================================================
function renderMonitor() {
    if (!proktorMonitorBody) return;

    if (!selectedExamId || !selectedExamData) {
        proktorMonitorBody.innerHTML = `<tr><td colspan="9" class="text-center">Pilih ujian terlebih dahulu...</td></tr>`;
        return;
    }

    let countMengerjakan = 0;
    let countSelesai = 0;

    if (santriKelasList.length === 0) {
        proktorMonitorBody.innerHTML = `<tr><td colspan="9" class="text-center">Tidak ada santri di kelas ${selectedExamData.kelas}.</td></tr>`;
        monTotalSantri.textContent = "0";
        monMengerjakan.textContent = "0";
        monSelesai.textContent = "0";
        return;
    }

    const rowsHtml = santriKelasList.map((s, idx) => {
        const h = hasilMap[s.uid];
        const n = nilaiMap[s.uid];

        let statusText = "BELUM";
        let statusClass = "status-closed";
        let progres = "-";
        let pelanggaran = 0;

        if (h) {
            pelanggaran = h.pelanggaran || 0;
            const terjawab = h.jawaban ? Object.keys(h.jawaban).length : 0;
            const total = selectedExamData.totalSoal || selectedExamData.soal?.length || 0;

            if (h.status === "selesai") {
                statusText = "SELESAI";
                statusClass = "status-selesai";
                progres = `${terjawab} / ${total}`;
                countSelesai++;
            } else {
                statusText = "MENGERJAKAN";
                statusClass = "status-mengerjakan";
                progres = `${terjawab} / ${total}`;
                countMengerjakan++;
            }
        }

        const nilaiTampil = n ? `<strong>${n.skor}</strong>` : "-";

        return `
            <tr>
                <td>${idx + 1}</td>
                <td>${s.nama || "-"}</td>
                <td>${s.nisn || "-"}</td>
                <td>${s.kelas || "-"}</td>
                <td><span class="status-pill ${statusClass}">${statusText}</span></td>
                <td>${progres}</td>
                <td>${pelanggaran}</td>
                <td>${nilaiTampil}</td>
                <td>
                    <div style="display:flex; gap:5px; flex-wrap:wrap;">
                        ${h ? `<button class="btn btn-sm btn-outline" data-action="reset" data-uid="${s.uid}">Reset</button>` : ""}
                        ${h && h.status === "selesai" ? `<button class="btn btn-sm btn-success" data-action="score" data-uid="${s.uid}">Hitung Nilai</button>` : ""}
                    </div>
                </td>
            </tr>
        `;
    }).join("");

    proktorMonitorBody.innerHTML = rowsHtml;
    monTotalSantri.textContent = String(santriKelasList.length);
    monMengerjakan.textContent = String(countMengerjakan);
    monSelesai.textContent = String(countSelesai);
}

// =========================================================
// AKSI MONITOR: RESET & HITUNG NILAI PER SANTRI
// =========================================================
proktorMonitorBody?.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;

    const action = btn.getAttribute("data-action");
    const uid = btn.getAttribute("data-uid");
    const santri = santriKelasList.find(s => s.uid === uid);
    if (!santri || !selectedExamId) return;

    if (action === "reset") {
        const yakin = confirm(`Reset ujian untuk ${santri.nama} (${santri.nisn})? Jawaban dan nilai akan dihapus.`);
        if (!yakin) return;

        try {
            await deleteDoc(doc(db, "hasil_ujian", `${uid}_${selectedExamId}`));
            await deleteDoc(doc(db, "nilai_ujian", `${uid}_${selectedExamId}`));
            showModal("Reset Berhasil", `Data ujian ${santri.nama} telah dihapus.`);
        } catch (err) {
            showModal("Gagal Reset", err.message);
        }
    }

    if (action === "score") {
        try {
            await hitungNilaiSatuSantri(santri);
            showModal("Nilai Dihitung", `Nilai untuk ${santri.nama} berhasil digenerate.`);
        } catch (err) {
            showModal("Gagal Hitung Nilai", err.message);
        }
    }
});

async function hitungNilaiSatuSantri(santri, kunciCache = null) {
    const h = hasilMap[santri.uid];
    if (!h || h.status !== "selesai") {
        throw new Error("Santri belum menyelesaikan ujian.");
    }

    let kunciData = kunciCache;
    if (!kunciData) {
        const kunciSnap = await getDoc(doc(db, "kunci_jawaban", selectedExamId));
        if (!kunciSnap.exists()) throw new Error("Kunci jawaban tidak ditemukan di database.");
        kunciData = kunciSnap.data();
    }

    const totalSoal = selectedExamData.totalSoal || selectedExamData.soal?.length || 0;
    const result = calculateScore(h.jawaban, kunciData.kunci, totalSoal);

    const nilaiDocId = `${santri.uid}_${selectedExamId}`;
    await setDoc(doc(db, "nilai_ujian", nilaiDocId), {
        santriUid: santri.uid,
        nama: santri.nama,
        nisn: santri.nisn,
        kelas: santri.kelas,
        idUjian: selectedExamId,
        namaMapel: selectedExamData.namaMapel,
        skor: result.skor,
        benar: result.benar,
        salah: result.salah,
        kosong: result.kosong,
        totalSoal: result.totalSoal,
        pelanggaran: h.pelanggaran || 0,
        dinilaiOleh: currentProktor?.nama || "Proktor",
        waktuDinilai: Date.now()
    });
}

// =========================================================
// GENERATE NILAI MASSAL
// =========================================================
btnGenerateNilaiMassal?.addEventListener("click", async () => {
    if (!selectedExamId || !selectedExamData) {
        showModal("Pilih Ujian", "Silakan pilih ujian terlebih dahulu.");
        return;
    }

    const filterKelas = proktorFilterKelasNilai.value;
    const targetSantri = santriKelasList.filter(s => !filterKelas || String(s.kelas) === String(filterKelas));
    const siapDinilai = targetSantri.filter(s => hasilMap[s.uid] && hasilMap[s.uid].status === "selesai");

    if (siapDinilai.length === 0) {
        showModal("Tidak Ada Santri Selesai", "Belum ada santri berstatus SELESAI untuk dinilai.");
        return;
    }

    btnGenerateNilaiMassal.disabled = true;
    proktorGenerateStatus.textContent = "Menghitung nilai...";
    proktorGenerateStatus.style.color = "#1c7ed6";

    try {
        const kunciSnap = await getDoc(doc(db, "kunci_jawaban", selectedExamId));
        if (!kunciSnap.exists()) throw new Error("Kunci jawaban tidak ditemukan.");
        const kunciData = kunciSnap.data();

        let sukses = 0;
        for (const s of siapDinilai) {
            try {
                await hitungNilaiSatuSantri(s, kunciData);
                sukses++;
            } catch (err) {
                console.error("Gagal hitung", s.nama, err);
            }
        }

        proktorGenerateStatus.textContent = `Selesai: ${sukses} santri dinilai.`;
        proktorGenerateStatus.style.color = "#198754";
        showModal("Generate Nilai Selesai", `Berhasil menghitung nilai untuk ${sukses} santri. Nilai dapat digenerate ulang jika diperlukan.`);
    } catch (err) {
        proktorGenerateStatus.textContent = "Gagal: " + err.message;
        proktorGenerateStatus.style.color = "#dc2626";
        showModal("Gagal Generate Nilai", err.message);
    } finally {
        btnGenerateNilaiMassal.disabled = false;
    }
});