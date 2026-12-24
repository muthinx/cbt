// =========================================================
// ENGINE BANK SOAL & HELPER CBT
// =========================================================

/**
 * Validasi struktur JSON soal (Opsi A: array { teks, benar })
 */
export function validateExamJson(data) {
    const errors = [];

    if (!data || typeof data !== "object") {
        return { valid: false, errors: ["Root JSON harus berupa objek."] };
    }

    const requiredStrings = ["idUjian", "namaMapel", "tanggalUjian", "jamUjian"];
    for (const field of requiredStrings) {
        if (!data[field] || String(data[field]).trim() === "") {
            errors.push(`Field "${field}" wajib diisi.`);
        }
    }

    if (data.kelas === undefined || data.kelas === null || String(data.kelas).trim() === "") {
        errors.push('Field "kelas" wajib diisi (misal "7").');
    }

    if (!data.durasiMenit || Number(data.durasiMenit) <= 0) {
        errors.push('Field "durasiMenit" harus berupa angka lebih dari 0.');
    }

    if (!Array.isArray(data.soal) || data.soal.length === 0) {
        errors.push('Field "soal" harus berupa array dan tidak boleh kosong.');
    } else {
        data.soal.forEach((q, idx) => {
            const label = `Soal ke-${idx + 1}`;
            if (!q.teks || String(q.teks).trim() === "") {
                errors.push(`${label}: "teks" tidak boleh kosong.`);
            }
            if (!Array.isArray(q.opsi) || q.opsi.length !== 4) {
                errors.push(`${label}: "opsi" harus berisi tepat 4 pilihan.`);
            } else {
                let trueCount = 0;
                q.opsi.forEach((opt, oIdx) => {
                    if (!opt || typeof opt.teks !== "string" || opt.teks.trim() === "") {
                        errors.push(`${label} opsi ${oIdx + 1}: "teks" harus string tidak kosong.`);
                    }
                    if (typeof opt.benar !== "boolean") {
                        errors.push(`${label} opsi ${oIdx + 1}: "benar" harus boolean (true/false).`);
                    }
                    if (opt.benar === true) trueCount++;
                });
                if (trueCount !== 1) {
                    errors.push(`${label}: harus ada tepat 1 opsi dengan "benar": true (saat ini ${trueCount}).`);
                }
            }
        });
    }

    return { valid: errors.length === 0, errors };
}

/**
 * Memecah JSON ujian menjadi 2 dokumen Firestore:
 * 1) examDoc (untuk koleksi ujian/{idUjian}) -> tanpa kunci benar
 * 2) answerKeyDoc (untuk koleksi kunci_jawaban/{idUjian}) -> map nomor soal -> index opsi benar (0-3)
 */
export function splitExamForFirestore(data) {
    const kunci = {};
    const soalPublik = data.soal.map((q, idx) => {
        const no = q.no !== undefined ? Number(q.no) : idx + 1;
        let correctIndex = 0;

        const opsiPublik = q.opsi.map((opt, oIdx) => {
            if (opt.benar === true) correctIndex = oIdx;
            return { teks: opt.teks };
        });

        kunci[String(no)] = correctIndex;

        return {
            no,
            teks: q.teks,
            opsi: opsiPublik
        };
    });

    const examDoc = {
        idUjian: String(data.idUjian).trim(),
        namaMapel: String(data.namaMapel).trim(),
        kelas: String(data.kelas).trim(),
        tahun: Number(data.tahun) || new Date().getFullYear(),
        tanggalUjian: String(data.tanggalUjian).trim(),
        jamUjian: String(data.jamUjian).trim(),
        durasiMenit: Number(data.durasiMenit),
        acakSoal: data.acakSoal !== false,
        acakOpsi: data.acakOpsi !== false,
        totalSoal: soalPublik.length,
        soal: soalPublik
    };

    const answerKeyDoc = {
        idUjian: examDoc.idUjian,
        kunci
    };

    return { examDoc, answerKeyDoc };
}

/**
 * Menggabungkan kembali examDoc + answerKeyDoc menjadi format JSON upload
 * untuk fitur Download JSON di Admin
 */
export function reconstructExamJson(examDoc, answerKeyDoc) {
    const kunciMap = answerKeyDoc?.kunci || {};

    const soalLengkap = (examDoc.soal || []).map((q, idx) => {
        const no = q.no !== undefined ? q.no : idx + 1;
        const correctIdx = kunciMap[String(no)];

        return {
            no,
            teks: q.teks,
            opsi: (q.opsi || []).map((opt, oIdx) => ({
                teks: opt.teks,
                benar: oIdx === correctIdx
            }))
        };
    });

    return {
        idUjian: examDoc.idUjian,
        namaMapel: examDoc.namaMapel,
        kelas: examDoc.kelas,
        tahun: examDoc.tahun,
        tanggalUjian: examDoc.tanggalUjian,
        jamUjian: examDoc.jamUjian,
        durasiMenit: examDoc.durasiMenit,
        acakSoal: examDoc.acakSoal !== false,
        acakOpsi: examDoc.acakOpsi !== false,
        soal: soalLengkap
    };
}

/**
 * Fisher-Yates Shuffle
 */
function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

/**
 * Membuat urutan soal & opsi acak untuk satu santri.
 * Hasil:
 *  - urutanSoal: [indeksAsliSoal, ...] sepanjang jumlah soal
 *  - urutanOpsi: [ [indeksAsliOpsi, ...], ... ] sepanjang jumlah soal
 */
export function generatePermutation(examDoc) {
    const total = examDoc.soal.length;
    let urutanSoal = Array.from({ length: total }, (_, i) => i);

    if (examDoc.acakSoal !== false) {
        urutanSoal = shuffleArray(urutanSoal);
    }

    const urutanOpsi = urutanSoal.map(() => {
        let opsiIdx = [0, 1, 2, 3];
        if (examDoc.acakOpsi !== false) {
            opsiIdx = shuffleArray(opsiIdx);
        }
        return { order: opsiIdx };
    });

    return { urutanSoal, urutanOpsi };
}

/**
 * Menghitung nilai akhir santri
 * jawabanSantri: { "1": 2, "2": 0, ... } (key = no soal asli, value = index opsi asli)
 * kunciMap: { "1": 2, ... }
 */
export function calculateScore(jawabanSantri, kunciMap, totalSoal) {
    let benar = 0;
    let salah = 0;
    let kosong = 0;

    const jawaban = jawabanSantri || {};

    for (let i = 1; i <= totalSoal; i++) {
        // Coba cari berdasarkan nomor urut 1..totalSoal
        const key = String(i);
        if (jawaban[key] === undefined || jawaban[key] === null) {
            kosong++;
        } else if (Number(jawaban[key]) === Number(kunciMap[key])) {
            benar++;
        } else {
            salah++;
        }
    }

    const skor = totalSoal > 0 ? Math.round((benar / totalSoal) * 100 * 100) / 100 : 0;

    return { skor, benar, salah, kosong, totalSoal };
}

/**
 * Generate token 6 digit angka acak
 */
export function generateSixDigitToken() {
    return String(Math.floor(100000 + Math.random() * 900000));
}

/**
 * Parser CSV sederhana (mendukung koma & kutip ganda)
 * Format: nama,nisn,nism,kelas
 */
export function parseSantriCsv(csvText) {
    const lines = csvText
        .replace(/\r\n/g, "\n")
        .replace(/\r/g, "\n")
        .split("\n")
        .map(l => l.trim())
        .filter(l => l.length > 0);

    if (lines.length < 2) {
        return { valid: false, error: "CSV kosong atau hanya berisi header.", rows: [] };
    }

    const rows = [];
    for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(",").map(c => c.trim().replace(/^"|"$/g, ""));
        if (cols.length < 4) {
            rows.push({ line: i + 1, error: "Kolom kurang dari 4 (nama,nisn,nism,kelas)." });
            continue;
        }
        const [nama, nisn, nism, kelas] = cols;
        if (!nama || !nisn || !nism || !kelas) {
            rows.push({ line: i + 1, error: "Ada kolom yang kosong." });
            continue;
        }
        rows.push({ line: i + 1, nama, nisn, nism, kelas });
    }

    return { valid: true, rows };
}

/**
 * Trigger download file JSON
 */
export function downloadJsonFile(filename, dataObj) {
    const blob = new Blob([JSON.stringify(dataObj, null, 2)], {
        type: "application/json;charset=utf-8"
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

/**
 * Trigger download / export CSV dari array of object
 */
export function downloadCsvFile(filename, headers, rows) {
    const escapeCell = (val) => {
        const str = val === null || val === undefined ? "" : String(val);
        if (str.includes(",") || str.includes('"') || str.includes("\n")) {
            return `"${str.replace(/"/g, '""')}"`;
        }
        return str;
    };

    const csvLines = [
        headers.map(escapeCell).join(","),
        ...rows.map(r => r.map(escapeCell).join(","))
    ];

    const blob = new Blob(["\uFEFF" + csvLines.join("\n")], {
        type: "text/csv;charset=utf-8;"
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}