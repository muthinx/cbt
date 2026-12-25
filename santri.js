import { db } from "./firebase-config.js";
import { requireRole } from "./auth.js";
import {
    collection,
    doc,
    getDoc,
    getDocs,
    setDoc,
    updateDoc,
    query,
    where,
    onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { generatePermutation } from "./soal.js";

// =========================================================
// STATE & ELEMEN DOM
// =========================================================
let currentUser = null;
let santriProfile = null;
let examsKelasList = [];
let hasilUjianMap = {};
let unsubExams = null;
let unsubHasil = null;

// State Pengerjaan Soal
let activeExam = null;
let activeHasil = null;
let activeDocId = "";
let currentIndex = 0;
let quizTimerInterval = null;
let isQuizActive = false;
let isFinishing = false;
let violationCooldown = false;
let antiCheatListenersBound = false;

// DOM Dasbor
const santriBannerIdentity = document.getElementById("santriBannerIdentity");
const btnRefreshUjian = document.getElementById("btnRefreshUjian");
const santriExamGrid = document.getElementById("santriExamGrid");
const santriDashboardView = document.getElementById("santriDashboardView");
const santriQuizView = document.getElementById("santriQuizView");

// DOM Quiz
const quizExamTitle = document.getElementById("quizExamTitle");
const quizTimerDisplay = document.getElementById("quizTimerDisplay");
const questionNumberLabel = document.getElementById("questionNumberLabel");
const questionText = document.getElementById("questionText");
const optionsContainer = document.getElementById("optionsContainer");
const numberGrid = document.getElementById("numberGrid");
const btnPrev = document.getElementById("btnPrev");
const btnNext = document.getElementById("btnNext");
const btnDoubt = document.getElementById("btnDoubt");
const btnFinishExam = document.getElementById("btnFinishExam");
const sidebarSantriName = document.getElementById("sidebarSantriName");
const sidebarSantriMeta = document.getElementById("sidebarSantriMeta");
const fontButtons = document.querySelectorAll(".font-btn");

// DOM Modal Token
const tokenModal = document.getElementById("tokenModal");
const tokenModalExamName = document.getElementById("tokenModalExamName");
const tokenInput = document.getElementById("tokenInput");
const tokenErrorMsg = document.getElementById("tokenErrorMsg");
const btnCancelToken = document.getElementById("btnCancelToken");
const btnSubmitToken = document.getElementById("btnSubmitToken");
let pendingExamToEnter = null;

// DOM Modal Peringatan Anti-Cheat
const warningModal = document.getElementById("warningModal");
const warningMessage = document.getElementById("warningMessage");
const violationCounter = document.getElementById("violationCounter");
const btnBackFullscreen = document.getElementById("btnBackFullscreen");

// DOM Modal Selesai
const finishModal = document.getElementById("finishModal");
const btnCancelFinish = document.getElementById("btnCancelFinish");
const btnConfirmFinish = document.getElementById("btnConfirmFinish");

// =========================================================
// INISIALISASI & GUARD
// =========================================================
requireRole("santri").then(({ user, profile }) => {
    currentUser = user;
    santriProfile = profile;

    const identityText = `${profile.nama} - ${profile.nisn} (Kelas ${profile.kelas})`;
    if (santriBannerIdentity) santriBannerIdentity.textContent = identityText;
    if (sidebarSantriName) sidebarSantriName.textContent = profile.nama;
    if (sidebarSantriMeta) sidebarSantriMeta.textContent = `${profile.nisn} - Kelas ${profile.kelas}`;

    listenExamsForSantri();
    listenHasilForSantri();
}).catch(() => {});

// =========================================================
// DASBOR SANTRI: DAFTAR UJIAN & STATUS
// =========================================================
function listenExamsForSantri() {
    if (unsubExams) unsubExams();
    unsubExams = onSnapshot(collection(db, "ujian"), (snap) => {
        examsKelasList = snap.docs
            .map(d => ({ id: d.id, ...d.data() }))
            .filter(e => String(e.kelas) === String(santriProfile.kelas))
            .sort((a, b) => a.idUjian.localeCompare(b.idUjian));

        renderSantriExamGrid();
    });
}

function listenHasilForSantri() {
    if (unsubHasil) unsubHasil();
    const q = query(collection(db, "hasil_ujian"), where("santriUid", "==", currentUser.uid));
    unsubHasil = onSnapshot(q, (snap) => {
        hasilUjianMap = {};
        snap.docs.forEach(d => {
            const data = d.data();
            if (data.idUjian) {
                hasilUjianMap[data.idUjian] = { docId: d.id, ...data };
            }
        });
        renderSantriExamGrid();
    });
}

btnRefreshUjian?.addEventListener("click", () => {
    renderSantriExamGrid();
});

function renderSantriExamGrid() {
    if (!santriExamGrid) return;

    if (examsKelasList.length === 0) {
        santriExamGrid.innerHTML = `<div class="text-center w-100">Belum ada ujian untuk kelas ${santriProfile.kelas}.</div>`;
        return;
    }

    santriExamGrid.innerHTML = examsKelasList.map(exam => {
        const h = hasilUjianMap[exam.idUjian];
        let badgeText = "BELUM DIKERJAKAN";
        let badgeClass = "badge-open";

        if (h) {
            if (h.status === "selesai") {
                badgeText = "SUDAH DIKERJAKAN";
                badgeClass = "badge-done";
            } else if (h.status === "mengerjakan") {
                badgeText = "SEDANG MENGERJAKAN";
                badgeClass = "badge-working";
            }
        } else if (exam.isOpen !== true) {
            badgeText = "BELUM DIBUKA";
            badgeClass = "badge-closed";
        }

        return `
            <div class="exam-card" data-exam-id="${exam.idUjian}">
                <span class="badge-status ${badgeClass}">${badgeText}</span>
                <div class="exam-card-body">
                    <h3>${exam.namaMapel} - Kelas ${exam.kelas}</h3>
                    <span class="exam-year">${exam.tahun || ""}</span>
                </div>
                <div class="exam-card-meta">
                    <span><i class="fa-regular fa-calendar"></i> ${exam.tanggalUjian}</span>
                    <span><i class="fa-regular fa-clock"></i> ${exam.jamUjian}</span>
                    <span><i class="fa-regular fa-circle-check"></i> ${exam.durasiMenit} Menit</span>
                </div>
            </div>
        `;
    }).join("");
}

// Delegasi klik kartu ujian
santriExamGrid?.addEventListener("click", (e) => {
    const card = e.target.closest(".exam-card");
    if (!card) return;

    const examId = card.getAttribute("data-exam-id");
    const exam = examsKelasList.find(x => x.idUjian === examId);
    if (!exam) return;

    const h = hasilUjianMap[examId];
    if (h && h.status === "selesai") {
        alert("Ujian ini sudah Anda selesaikan dan tidak dapat dibuka kembali.");
        return;
    }

    if (exam.isOpen !== true) {
        alert("Ujian belum dibuka oleh Admin/Proktor.");
        return;
    }

    // Buka modal token
    pendingExamToEnter = exam;
    tokenModalExamName.textContent = `${exam.namaMapel} - Kelas ${exam.kelas}`;
    tokenInput.value = "";
    tokenErrorMsg.classList.add("hidden");
    tokenModal.classList.remove("hidden");
    tokenInput.focus();
});

// =========================================================
// MODAL TOKEN
// =========================================================
btnCancelToken?.addEventListener("click", () => {
    tokenModal.classList.add("hidden");
    pendingExamToEnter = null;
});

tokenInput?.addEventListener("input", () => {
    tokenInput.value = tokenInput.value.replace(/\D/g, "").slice(0, 6);
});

btnSubmitToken?.addEventListener("click", async () => {
    if (!pendingExamToEnter) return;

    const inputToken = tokenInput.value.trim();
    if (inputToken.length !== 6) {
        tokenErrorMsg.textContent = "Token harus 6 digit angka.";
        tokenErrorMsg.classList.remove("hidden");
        return;
    }

    // Request fullscreen langsung di dalam gestur klik sebelum await
    try {
        if (document.documentElement.requestFullscreen) {
            await document.documentElement.requestFullscreen();
        }
    } catch (fsErr) {
        console.warn("Fullscreen ditolak browser:", fsErr);
    }

    btnSubmitToken.disabled = true;
    tokenErrorMsg.classList.add("hidden");

    try {
        const sesiRef = doc(db, "sesi_ujian", pendingExamToEnter.idUjian);
        const sesiSnap = await getDoc(sesiRef);

        if (!sesiSnap.exists()) {
            throw new Error("Sesi ujian belum tersedia. Hubungi Proktor/Admin.");
        }

        const sesi = sesiSnap.data();
        if (!sesi.token || sesi.token !== inputToken) {
            throw new Error("Token tidak cocok. Periksa kembali atau minta token terbaru.");
        }
        if (!sesi.expiredAt || Number(sesi.expiredAt) <= Date.now()) {
            throw new Error("Token sudah kadaluarsa (lebih dari 10 menit). Minta Admin generate ulang.");
        }

        // Token valid -> masuk ujian
        const exam = pendingExamToEnter;
        const examSnap = await getDoc(doc(db, "ujian", exam.idUjian));
        if (!examSnap.exists()) throw new Error("Data soal ujian tidak ditemukan.");
        const examData = examSnap.data();

        const docId = `${currentUser.uid}_${exam.idUjian}`;
        const hasilRef = doc(db, "hasil_ujian", docId);
        const hasilSnap = await getDoc(hasilRef);

        let hasilData;
        if (hasilSnap.exists()) {
            hasilData = hasilSnap.data();
            if (hasilData.status === "selesai") {
                throw new Error("Ujian sudah selesai.");
            }
        } else {
            // Buat permutasi baru khusus santri ini
            const perm = generatePermutation(examData);
            hasilData = {
                santriUid: currentUser.uid,
                nama: santriProfile.nama,
                nisn: santriProfile.nisn,
                kelas: santriProfile.kelas,
                idUjian: exam.idUjian,
                namaMapel: examData.namaMapel,
                status: "mengerjakan",
                jawaban: {},
                raguRagu: [],
                nomorAktif: 0,
                progresTerjawab: 0,
                pelanggaran: 0,
                urutanSoal: perm.urutanSoal,
                urutanOpsi: perm.urutanOpsi,
                waktuMulai: Date.now(),
                waktuSelesai: null,
                terakhirAktif: Date.now()
            };
            await setDoc(hasilRef, hasilData);
        }

        // Cek apakah waktu sudah habis saat resume
        const endTime = Number(hasilData.waktuMulai) + Number(examData.durasiMenit) * 60000;
        if (Date.now() >= endTime) {
            activeExam = { id: exam.idUjian, ...examData };
            activeHasil = hasilData;
            activeDocId = docId;
            await finalizeExam(true);
            return;
        }

        tokenModal.classList.add("hidden");
        pendingExamToEnter = null;

        startQuizSession({ id: exam.idUjian, ...examData }, hasilData, docId);
    } catch (err) {
        // Jika gagal validasi token, keluar dari fullscreen yang sempat diminta
        try {
            if (document.fullscreenElement) {
                await document.exitFullscreen();
            }
        } catch (_) {}

        tokenErrorMsg.textContent = err.message;
        tokenErrorMsg.classList.remove("hidden");
    } finally {
        btnSubmitToken.disabled = false;
    }
});

// =========================================================
// MULAI SESI KUIS
// =========================================================
function startQuizSession(exam, hasilData, docId) {
    activeExam = exam;
    activeHasil = hasilData;
    activeDocId = docId;
    currentIndex = Number(hasilData.nomorAktif) || 0;

    // Pastikan struktur jawaban & ragu-ragu ada
    if (!activeHasil.jawaban) activeHasil.jawaban = {};
    if (!Array.isArray(activeHasil.raguRagu)) activeHasil.raguRagu = [];
    if (!activeHasil.pelanggaran) activeHasil.pelanggaran = 0;

    isQuizActive = true;
    isFinishing = false;

    santriDashboardView.classList.add("hidden");
    santriQuizView.classList.remove("hidden");

    quizExamTitle.textContent = `${exam.namaMapel} - Kelas ${exam.kelas}`;
    sidebarSantriName.textContent = santriProfile.nama;
    sidebarSantriMeta.textContent = `${santriProfile.nisn} - Kelas ${santriProfile.kelas}`;

    renderQuestion();
    startQuizTimer();
    bindAntiCheat();
}

// =========================================================
// RENDER SOAL & OPSI TERACAK
// =========================================================
function renderQuestion() {
    if (!activeExam || !activeHasil) return;

    const total = activeHasil.urutanSoal.length;
    if (currentIndex < 0) currentIndex = 0;
    if (currentIndex >= total) currentIndex = total - 1;

    const origQIndex = activeHasil.urutanSoal[currentIndex];
    const q = activeExam.soal[origQIndex];
    const opsiEntry = activeHasil.urutanOpsi[currentIndex];
    const opsiOrder = Array.isArray(opsiEntry) ? opsiEntry : opsiEntry.order;

questionNumberLabel.textContent = `Nomor Soal ${currentIndex + 1}`;
    questionText.textContent = q.teks;

    // Render opsi A-D sesuai urutan teracak
    optionsContainer.innerHTML = "";
    opsiOrder.forEach((origOptIdx, displayPos) => {
        const opt = q.opsi[origOptIdx];
        const badgeLetter = String.fromCharCode(65 + displayPos); // A, B, C, D
        const isSelected = Number(activeHasil.jawaban[String(q.no)]) === Number(origOptIdx);

        const optionEl = document.createElement("div");
        optionEl.className = `option-item ${isSelected ? "selected" : ""}`;
        optionEl.innerHTML = `
            <span class="option-text arabic-text">${opt.teks}</span>
            <span class="option-badge">${badgeLetter}</span>
        `;
        optionEl.addEventListener("click", () => selectOption(origOptIdx));
        optionsContainer.appendChild(optionEl);
    });

    // Tombol Ragu-ragu
    const isDoubt = activeHasil.raguRagu.includes(q.no);
    btnDoubt.classList.toggle("active-doubt", isDoubt);

    // Tombol Prev / Next
    btnPrev.disabled = currentIndex === 0;
    btnNext.disabled = currentIndex === total - 1;

    renderNumberGrid();
}

function selectOption(origOptIdx) {
    const origQIndex = activeHasil.urutanSoal[currentIndex];
    const q = activeExam.soal[origQIndex];

    activeHasil.jawaban[String(q.no)] = Number(origOptIdx);
    saveProgressToFirestore();
    renderQuestion();
}

btnDoubt?.addEventListener("click", () => {
    if (!activeHasil) return;
    const origQIndex = activeHasil.urutanSoal[currentIndex];
    const q = activeExam.soal[origQIndex];

    const idx = activeHasil.raguRagu.indexOf(q.no);
    if (idx >= 0) {
        activeHasil.raguRagu.splice(idx, 1);
    } else {
        activeHasil.raguRagu.push(q.no);
    }

    saveProgressToFirestore();
    renderQuestion();
});

btnPrev?.addEventListener("click", () => {
    if (currentIndex > 0) {
        currentIndex--;
        saveProgressToFirestore();
        renderQuestion();
    }
});

btnNext?.addEventListener("click", () => {
    if (activeHasil && currentIndex < activeHasil.urutanSoal.length - 1) {
        currentIndex++;
        saveProgressToFirestore();
        renderQuestion();
    }
});

function renderNumberGrid() {
    if (!numberGrid || !activeHasil) return;
    const total = activeHasil.urutanSoal.length;

    numberGrid.innerHTML = "";
    for (let i = 0; i < total; i++) {
        const origQIndex = activeHasil.urutanSoal[i];
        const q = activeExam.soal[origQIndex];

        const btn = document.createElement("button");
        btn.className = "num-btn";
        btn.textContent = i + 1;

        if (i === currentIndex) btn.classList.add("active");
        if (activeHasil.jawaban[String(q.no)] !== undefined) btn.classList.add("answered");
        if (activeHasil.raguRagu.includes(q.no)) btn.classList.add("doubtful");

        btn.addEventListener("click", () => {
            currentIndex = i;
            saveProgressToFirestore();
            renderQuestion();
        });

        numberGrid.appendChild(btn);
    }
}

// =========================================================
// AUTOSAVE KE FIRESTORE
// =========================================================
function saveProgressToFirestore() {
    if (!activeHasil || !activeDocId || isFinishing) return;

    const terjawab = Object.keys(activeHasil.jawaban || {}).length;

    // Update lokal dulu
    activeHasil.nomorAktif = currentIndex;
    activeHasil.progresTerjawab = terjawab;

    const payload = {
        jawaban: activeHasil.jawaban,
        raguRagu: activeHasil.raguRagu,
        nomorAktif: currentIndex,
        progresTerjawab: terjawab,
        pelanggaran: activeHasil.pelanggaran,
        terakhirAktif: Date.now()
    };

    // Fire-and-forget update; tetap sinkron di background
    updateDoc(doc(db, "hasil_ujian", activeDocId), payload).catch(err => {
        console.error("Autosave gagal:", err);
    });
}

// =========================================================
// TIMER MANDIRI (BERLANJUT SAAT RE-LOGIN)
// =========================================================
function startQuizTimer() {
    if (quizTimerInterval) clearInterval(quizTimerInterval);

    const update = () => {
        if (!activeExam || !activeHasil || isFinishing) return;

        const endTime = Number(activeHasil.waktuMulai) + Number(activeExam.durasiMenit) * 60000;
        const remainingMs = endTime - Date.now();

        if (remainingMs <= 0) {
            quizTimerDisplay.textContent = "00:00:00";
            clearInterval(quizTimerInterval);
            finalizeExam(true);
            return;
        }

        const totalSec = Math.floor(remainingMs / 1000);
        const h = Math.floor(totalSec / 3600);
        const m = Math.floor((totalSec % 3600) / 60);
        const s = totalSec % 60;

        quizTimerDisplay.textContent =
            `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    };

    update();
    quizTimerInterval = setInterval(update, 1000);
}

// =========================================================
// ANTI-CHEAT & FULLSCREEN
// =========================================================
function registerViolation(reasonText) {
    if (!isQuizActive || isFinishing || violationCooldown) return;

    violationCooldown = true;
    setTimeout(() => { violationCooldown = false; }, 2000);

    activeHasil.pelanggaran = (activeHasil.pelanggaran || 0) + 1;
    saveProgressToFirestore();

    warningMessage.textContent = `Pelanggaran terdeteksi: ${reasonText}`;
    violationCounter.textContent = String(activeHasil.pelanggaran);
    warningModal.classList.remove("hidden");
}

function handleVisibilityChange() {
    if (document.hidden && isQuizActive && !isFinishing) {
        registerViolation("Pindah tab / keluar dari halaman ujian");
    }
}

function handleFullscreenChange() {
    if (!document.fullscreenElement && isQuizActive && !isFinishing) {
        registerViolation("Keluar dari mode layar penuh (fullscreen)");
    }
}

function handleContextMenu(e) {
    if (isQuizActive && !isFinishing) {
        e.preventDefault();
        registerViolation("Klik kanan dilarang");
    }
}

function handleCopyPaste(e) {
    if (isQuizActive && !isFinishing) {
        e.preventDefault();
        registerViolation("Copy / Paste dilarang");
    }
}

function handleKeyDown(e) {
    if (!isQuizActive || isFinishing) return;

    const key = e.key.toUpperCase();
    const isF12 = key === "F12";
    const isCtrlShiftI = e.ctrlKey && e.shiftKey && (key === "I" || key === "J" || key === "C");
    const isCtrlU = e.ctrlKey && key === "U";

    if (isF12 || isCtrlShiftI || isCtrlU) {
        e.preventDefault();
        registerViolation("Shortcut inspect element / source dilarang");
    }
}

function bindAntiCheat() {
    if (antiCheatListenersBound) return;
    antiCheatListenersBound = true;

    document.addEventListener("visibilitychange", handleVisibilityChange);
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("contextmenu", handleContextMenu);
    document.addEventListener("copy", handleCopyPaste);
    document.addEventListener("cut", handleCopyPaste);
    document.addEventListener("paste", handleCopyPaste);
    document.addEventListener("keydown", handleKeyDown);
}

function unbindAntiCheat() {
    if (!antiCheatListenersBound) return;
    antiCheatListenersBound = false;

    document.removeEventListener("visibilitychange", handleVisibilityChange);
    document.removeEventListener("fullscreenchange", handleFullscreenChange);
    document.removeEventListener("contextmenu", handleContextMenu);
    document.removeEventListener("copy", handleCopyPaste);
    document.removeEventListener("cut", handleCopyPaste);
    document.removeEventListener("paste", handleCopyPaste);
    document.removeEventListener("keydown", handleKeyDown);
}

btnBackFullscreen?.addEventListener("click", async () => {
    warningModal.classList.add("hidden");
    try {
        if (document.documentElement.requestFullscreen) {
            await document.documentElement.requestFullscreen();
        }
    } catch (err) {
        console.warn("Gagal fullscreen:", err);
    }
});

// =========================================================
// SELESAI UJIAN (TANPA MENGHITUNG NILAI)
// =========================================================
btnFinishExam?.addEventListener("click", () => {
    if (!isQuizActive || isFinishing) return;
    finishModal.classList.remove("hidden");
});

btnCancelFinish?.addEventListener("click", () => {
    finishModal.classList.add("hidden");
    // Jika saat modal dibuka santri keluar fullscreen, minta kembali
    if (isQuizActive && !document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
    }
});

btnConfirmFinish?.addEventListener("click", async () => {
    finishModal.classList.add("hidden");
    await finalizeExam(false);
});

async function finalizeExam(isAutoTimeout) {
    if (isFinishing) return;
    isFinishing = true;
    isQuizActive = false;

    if (quizTimerInterval) {
        clearInterval(quizTimerInterval);
        quizTimerInterval = null;
    }

    unbindAntiCheat();

    // Keluar fullscreen
    try {
        if (document.fullscreenElement) {
            await document.exitFullscreen();
        }
    } catch (_) {}

    try {
        const terjawab = Object.keys(activeHasil.jawaban || {}).length;
        await updateDoc(doc(db, "hasil_ujian", activeDocId), {
            status: "selesai",
            waktuSelesai: Date.now(),
            nomorAktif: currentIndex,
            progresTerjawab: terjawab,
            pelanggaran: activeHasil.pelanggaran || 0,
            terakhirAktif: Date.now()
        });
    } catch (err) {
        console.error("Gagal menyimpan status selesai:", err);
        alert("Gagal menyimpan status selesai: " + err.message);
    }

    warningModal.classList.add("hidden");
    finishModal.classList.add("hidden");
    santriQuizView.classList.add("hidden");
    santriDashboardView.classList.remove("hidden");

    if (isAutoTimeout) {
        alert("Waktu ujian telah habis. Jawaban Anda telah tersimpan dan ujian diselesaikan otomatis.");
    } else {
        alert("Ujian berhasil diselesaikan. Terima kasih.");
    }

    activeExam = null;
    activeHasil = null;
    activeDocId = "";
    isFinishing = false;
}

// =========================================================
// PENGATUR UKURAN FONT (A A A)
// =========================================================
fontButtons.forEach(btn => {
    btn.addEventListener("click", () => {
        fontButtons.forEach(b => b.classList.remove("active"));
        btn.classList.add("active");

        const size = btn.getAttribute("data-size");
        document.body.classList.remove("font-small", "font-medium", "font-large");
        document.body.classList.add(`font-${size}`);
    });
});
