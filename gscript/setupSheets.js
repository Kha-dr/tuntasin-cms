/**
 * One-click formatter (menu: TuntasIn -> Setup / Format Sheets) and the
 * onEdit guard that keeps formula columns intact. Safe to re-run.
 */

// Apps Script setFormula() takes English syntax with commas, whatever the sheet locale.
const GUARDED_FORMULAS = {
  t_blueprint_ujian: {
    D2: '=BYROW(A2:A, LAMBDA(id, IF(id="", "", "[" & TEXTJOIN(",", TRUE, IFERROR(FILTER(json_builder!B2:B, json_builder!A2:A=id), "")) & "]")))',
  },
  json_builder: {
    A1: "=UNIQUE(rule_komposisi__t_blueprint_ujian!A1)",
    A2: "=ARRAYFORMULA(rule_komposisi__t_blueprint_ujian!A2:A)",
    B2: '=ARRAYFORMULA(IF(rule_komposisi__t_blueprint_ujian!B2:B="", "", "{""kategori"":""" & rule_komposisi__t_blueprint_ujian!B2:B & """,""jumlah"":" & rule_komposisi__t_blueprint_ujian!C2:C & ",""kesulitan"":""" & rule_komposisi__t_blueprint_ujian!D2:D & """,""budget_detik"":" & rule_komposisi__t_blueprint_ujian!E2:E & ",""skoring"":""" & rule_komposisi__t_blueprint_ujian!F2:F & """}"))',
  },
};

/**
 * Simple trigger. Undoes edits to formula areas: t_blueprint_ujian column D
 * (row 2 and below) and every cell of json_builder. Runs for the owner too,
 * which the sheet protection cannot block.
 */
function onEdit(e) {
  if (!e || !e.range) return;
  const sheet = e.range.getSheet();
  const name = sheet.getName();
  const r = e.range;

  if (name === "t_blueprint_ujian") {
    const col = 4;
    if (r.getColumn() > col || r.getLastColumn() < col || r.getLastRow() < 2)
      return;
    const top = Math.max(r.getRow(), 2);
    sheet.getRange(top, col, r.getLastRow() - top + 1, 1).clearContent();
    sheet.getRange("D2").setFormula(GUARDED_FORMULAS.t_blueprint_ujian.D2);
    if (r.getRow() === 1) sheet.getRange("D1").setValue("rule_komposisi");
    e.source.toast(
      "Kolom rule_komposisi otomatis dari rule_komposisi__t_blueprint_ujian.",
      "Dibatalkan",
      5,
    );
    return;
  }

  if (name === "json_builder") {
    r.clearContent();
    Object.entries(GUARDED_FORMULAS.json_builder).forEach(([a1, f]) =>
      sheet.getRange(a1).setFormula(f),
    );
    sheet.getRange("B1").setValue("json_object");
    e.source.toast(
      "json_builder hanya berisi rumus. Edit rule_komposisi__t_blueprint_ujian.",
      "Dibatalkan",
      5,
    );
  }
}

function setupSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const log = [];
  const step = (label, fn) => {
    try {
      const note = fn();
      log.push(`OK   ${label}${note ? ` (${note})` : ""}`);
    } catch (err) {
      log.push(`FAIL ${label}: ${err.message}`);
    }
  };

  step("Ensure columns", () => ensureColumns_(ss));
  step("Panduan tab", () => buildPanduan_(ss));
  step("Protect formula areas", () => protectFormulaAreas_(ss));
  step("Hide json_builder", () =>
    ss.getSheetByName("json_builder").hideSheet(),
  );
  step("Freeze headers + tab colors", () => styleTabs_(ss));
  step("Number/text formats", () => setFormats_(ss));
  step("Data validation", () => setValidation_(ss));
  step("Conditional formatting", () => setConditionalFormats_(ss));
  step("Header notes", () => setHeaderNotes_(ss));
  step("Filter views", () => addFilterViews_(ss));

  SpreadsheetApp.getUi().alert("Setup / Format Sheets\n\n" + log.join("\n"));
}

function ensureColumns_(ss) {
  const schema = {
    t_blueprint_ujian: [
      "id_jenis",
      "nama_ujian",
      "durasi_detik",
      "rule_komposisi",
      "deskripsi",
      "featured",
      "subscriber_only",
      "free_trial",
      "status_aktif",
    ],
    t_paket_ujian: [
      "id_paket",
      "nama_paket",
      "harga",
      "kuota",
      "jangka_waktu_hari",
      "jangka_waktu_jam",
      "deskripsi",
      "featured",
      "status_aktif",
    ],
  };

  const added = [];

  Object.entries(schema).forEach(([sheetName, expectedCols]) => {
    const sh = ss.getSheetByName(sheetName);
    if (!sh) return;
    const lastCol = sh.getLastColumn();
    const existing =
      lastCol > 0
        ? sh.getRange(1, 1, 1, lastCol).getValues()[0].map((v) => String(v).trim())
        : [];

    let currentLastCol = lastCol;
    expectedCols.forEach((col) => {
      if (!existing.includes(col)) {
        currentLastCol++;
        if (currentLastCol > sh.getMaxColumns()) {
          sh.insertColumnAfter(sh.getMaxColumns());
        }
        sh.getRange(1, currentLastCol).setValue(col);
        existing.push(col);
        added.push(`${sheetName}.${col}`);
      }
    });
  });

  return added.length ? `added columns: ${added.join(", ")}` : "";
}

// The person running setup (the owner) stays an editor automatically and cannot
// be removed, so stripping every listed editor leaves only them. No email lookup
// needed, which avoids the extra userinfo.email permission.
function protectFormulaAreas_(ss) {
  ss.getProtections(SpreadsheetApp.ProtectionType.RANGE)
    .filter((p) => p.getDescription().startsWith("CMS:"))
    .forEach((p) => p.remove());
  ss.getProtections(SpreadsheetApp.ProtectionType.SHEET)
    .filter((p) => p.getDescription().startsWith("CMS:"))
    .forEach((p) => p.remove());

  const rangeProt = ss
    .getSheetByName("t_blueprint_ujian")
    .getRange("D2:D")
    .protect()
    .setDescription("CMS: rule_komposisi auto-generated");
  const sheetProt = ss
    .getSheetByName("json_builder")
    .protect()
    .setDescription("CMS: json_builder formulas");
  [rangeProt, sheetProt].forEach((p) => {
    p.removeEditors(p.getEditors());
    if (p.canDomainEdit()) p.setDomainEdit(false);
  });
}

function styleTabs_(ss) {
  const colors = {
    Panduan: "#4a86e8",
    t_bank_soal: "#6aa84f",
    t_blueprint_ujian: "#6aa84f",
    rule_komposisi__t_blueprint_ujian: "#6aa84f",
    t_paket_ujian: "#6aa84f",
    t_promo: "#6aa84f",
    t_blogs: "#6aa84f",
    t_sla: "#6aa84f",
    rekap_pembayaran: "#e69138",
    t_feedback_soal: "#e69138",
    t_referral_config: "#e69138",
    json_builder: "#8e7cc3",
  };
  Object.entries(colors).forEach(([name, color]) => {
    const sh = ss.getSheetByName(name);
    if (!sh) return;
    sh.setTabColor(color);
    if (name !== "Panduan" && name !== "json_builder") sh.setFrozenRows(1);
  });
}

function colRange_(sheet, header) {
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const idx = headers.indexOf(header);
  if (idx === -1)
    throw new Error(`${sheet.getName()}: column "${header}" not found`);
  return sheet.getRange(2, idx + 1, sheet.getMaxRows() - 1, 1);
}

// Columns with a Table column type already control their own format and reject
// setNumberFormat, so those are skipped and listed.
function setFormats_(ss) {
  const soal = ss.getSheetByName("t_bank_soal");
  const rule = ss.getSheetByName("rule_komposisi__t_blueprint_ujian");
  const bp = ss.getSheetByName("t_blueprint_ujian");
  const paket = ss.getSheetByName("t_paket_ujian");
  const skipped = [];
  [
    [soal, "kesulitan", "0"],
    [soal, "kunci_jawaban", "@"],
    [bp, "durasi_detik", "0"],
    [rule, "jumlah", "0"],
    [rule, "budget_detik", "0"],
    [rule, "kesulitan", "@"],
    [rule, "skoring", "@"],
    ...(paket
      ? [
          [paket, "jangka_waktu_hari", "0"],
          [paket, "jangka_waktu_jam", "0"],
        ]
      : []),
  ].forEach(([sh, h, fmt]) => {
    try {
      colRange_(sh, h).setNumberFormat(fmt);
    } catch (err) {
      skipped.push(`${sh.getName()}.${h}`);
    }
  });
  return skipped.length
    ? `skipped typed Table columns: ${skipped.join(", ")}`
    : "";
}

function setValidation_(ss) {
  const soal = ss.getSheetByName("t_bank_soal");
  const rule = ss.getSheetByName("rule_komposisi__t_blueprint_ujian");
  const bp = ss.getSheetByName("t_blueprint_ujian");
  const paket = ss.getSheetByName("t_paket_ujian");
  const DV = SpreadsheetApp.newDataValidation;

  colRange_(soal, "kesulitan").setDataValidation(
    DV()
      .requireNumberBetween(1, 10)
      .setAllowInvalid(false)
      .setHelpText("Bilangan bulat 1-10")
      .build(),
  );
  colRange_(rule, "id_jenis").setDataValidation(
    DV()
      .requireValueInRange(bp.getRange("A2:A"), true)
      .setAllowInvalid(false)
      .setHelpText("Harus ada di t_blueprint_ujian.id_jenis")
      .build(),
  );
  const bool01 = DV()
    .requireValueInList(["0", "1"], true)
    .setAllowInvalid(false)
    .setHelpText("0 = nonaktif, 1 = aktif")
    .build();

  if (soal) {
    try {
      colRange_(soal, "status_aktif").setDataValidation(bool01);
    } catch (err) {
      // safe fallback
    }
  }

  if (bp) {
    ["featured", "subscriber_only", "free_trial", "status_aktif"].forEach((h) => {
      try {
        colRange_(bp, h).setDataValidation(bool01);
      } catch (err) {
        // safe fallback for missing or typed Table columns
      }
    });
  }

  if (paket) {
    ["featured", "status_aktif"].forEach((h) => {
      try {
        colRange_(paket, h).setDataValidation(bool01);
      } catch (err) {
        // safe fallback for missing or typed Table columns
      }
    });

    const nonNegative = DV()
      .requireNumberGreaterThanOrEqualTo(0)
      .setAllowInvalid(false)
      .setHelpText("Bilangan bulat >= 0 atau kosong")
      .build();
    ["jangka_waktu_hari", "jangka_waktu_jam"].forEach((h) => {
      try {
        colRange_(paket, h).setDataValidation(nonNegative);
      } catch (err) {
        // column may not exist yet
      }
    });
  }
}

// Hover notes on header cells: what goes in the column, with a real example.
const HEADER_NOTES = {
  t_bank_soal: {
    id: "Nomor unik soal. Diisi otomatis saat AI push. Jangan diubah dan jangan dipakai ulang: riwayat tryout siswa menyimpan nomor ini.",
    status_aktif: "1 = soal bisa muncul di tryout (setelah Export to D1). 0 = menunggu review atau dipensiunkan. Untuk menghapus soal, ubah ke 0.",
    kategori: "Path kategori dengan '/', contoh: SKB/Kemampuan Khusus/Risiko Fraud. Harus sama dengan, atau turunan dari, kategori di rule_komposisi agar terpakai.",
    kesulitan: "Tingkat kesulitan, bilangan bulat 1 (paling mudah) sampai 10 (paling sulit). Dipakai rule_komposisi untuk memilih soal.",
    soal: "Teks pertanyaan. Mendukung Markdown, rumus KaTeX ($...$) dan gambar SVG.",
    opsi_a: "Teks opsi A saja, tanpa awalan 'A.' atau 'a)'. Sama untuk opsi_b sampai opsi_e.",
    opsi_b: "Teks opsi B, tanpa awalan huruf.",
    opsi_c: "Teks opsi C, tanpa awalan huruf.",
    opsi_d: "Teks opsi D, tanpa awalan huruf.",
    opsi_e: "Teks opsi E, tanpa awalan huruf.",
    kunci_jawaban: "MUTLAK: satu huruf, contoh C. GRADASI (mis. TKP): 5 huruf urut dari skor tertinggi, contoh B,A,E,C,D.",
    penjelasan_jawaban: "Pembahasan yang tampil di halaman review setelah tryout.",
    alasan_a: "Kenapa opsi A benar atau salah. Untuk opsi yang benar boleh diisi '-'. Sama untuk alasan_b sampai alasan_e.",
    alasan_b: "Kenapa opsi B benar atau salah.",
    alasan_c: "Kenapa opsi C benar atau salah.",
    alasan_d: "Kenapa opsi D benar atau salah.",
    alasan_e: "Kenapa opsi E benar atau salah.",
  },
  t_blueprint_ujian: {
    id_jenis: "Kode unik jenis tryout, contoh SKB BATCH I. Dipakai rule_komposisi untuk menghubungkan aturan soal.",
    nama_ujian: "Nama tryout yang tampil ke siswa.",
    durasi_detik: "Total waktu pengerjaan dalam detik. Contoh 6000 = 100 menit.",
    rule_komposisi: "OTOMATIS dari tab rule_komposisi__t_blueprint_ujian. Jangan diisi manual (akan dibatalkan otomatis). '[]' = belum ada aturan.",
    deskripsi: "Deskripsi atau ringkasan tryout yang tampil pada kartu dan halaman informasi tryout.",
    featured: "1 = tryout disorot di dashboard sebagai rekomendasi utama. 0 = biasa.",
    subscriber_only: "1 = hanya dapat diakses oleh pelanggan aktif. 0 = dapat diakses oleh semua pengguna.",
    free_trial: "1 = uji coba gratis 1x khusus dashboard (hilang setelah user mengambil salah satu free_trial, tidak bisa diulang). 0 = tryout biasa.",
    status_aktif: "1 = tryout tampil ke siswa (setelah Export to D1). 0 = disembunyikan. Jangan aktifkan jika rule_komposisi '[]' atau soal belum cukup.",
  },
  rule_komposisi__t_blueprint_ujian: {
    id_jenis: "Tryout pemilik aturan ini. Pilih dari t_blueprint_ujian.id_jenis.",
    kategori: "Kategori soal yang diambil. Soal dengan kategori ini atau turunannya ikut terpilih. Contoh: SKB/Kemampuan Umum/Standar Audit.",
    jumlah: "Jumlah soal yang diambil dari kategori ini, bilangan bulat.",
    kesulitan: "Sebaran kesulitan: N%:kondisi dipisah koma, total 100%. Kondisi: <8, >8, 8-10 atau 5. Contoh: 75%:<8,25%:8-10. Tidak ada >= atau <=.",
    budget_detik: "Saran waktu per soal dalam detik (untuk fitur Time Bank).",
    skoring: "MUTLAK (benar 5, salah 0), MUTLAK:benar:salah (contoh MUTLAK:5:-5), GRADASI (5,4,3,2,1) atau GRADASI:5:4:3:2:1.",
  },
  t_paket_ujian: {
    id_paket: "Kode unik paket, contoh PKG_TEMPUR. Dipakai t_promo.id_paket.",
    nama_paket: "Nama paket yang tampil di halaman pembelian.",
    harga: "Harga dalam Rupiah, angka bulat tanpa titik. Hanya diubah pemilik.",
    kuota: "Tambahan kuota tryout yang didapat pembeli. Kosong = tidak menambah kuota.",
    jangka_waktu_hari: "Masa aktif langganan dalam hari, ditambahkan ke masa aktif pembeli. Kosong = bukan langganan.",
    jangka_waktu_jam: "Tambahan masa aktif langganan dalam jam (bisa digabung dengan hari, contoh: 1 hari + 3 jam, atau 0 hari + 3 jam). Kosong/0 = tidak menambah jam.",
    deskripsi: "Daftar fitur paket. Satu baris = satu poin di kartu paket.",
    featured: "1 = paket disorot sebagai rekomendasi. Sebaiknya hanya satu paket.",
    status_aktif: "1 = paket bisa dibeli. 0 = disembunyikan.",
  },
  t_promo: {
    id: "Nomor unik baris promo.",
    kode_promo: "Kode yang diketik pembeli (tidak peka huruf besar/kecil).",
    id_paket: "Paket yang bisa memakai kode ini (t_paket_ujian.id_paket).",
    persen_diskon: "Diskon persen dari harga. Jika nominal_diskon juga diisi, yang dipakai adalah potongan yang LEBIH KECIL.",
    nominal_diskon: "Diskon Rupiah. Jika persen_diskon juga diisi, berfungsi sebagai batas maksimal potongan.",
    batas_waktu: "Kode berlaku sampai waktu ini, format YYYY-MM-DD HH:MM:SS. Satu pengguna hanya bisa memakai kode sekali per periode.",
    status_aktif: "1 = kode bisa dipakai. 0 = nonaktif.",
  },
  t_referral_config: {
    id: "Nomor baris konfigurasi.",
    nominal_diskon: "Diskon Rupiah untuk pembeli yang memakai kode referral. Jika persen_diskon juga diisi, yang dipakai potongan yang lebih kecil.",
    min_penggunaan: "Setiap kode referral dipakai sebanyak ini, pemilik kode mendapat bonus. Minimal 1.",
    bonus_kuota: "Bonus kuota tryout untuk pemilik kode setiap mencapai min_penggunaan.",
    bonus_hari: "Bonus hari masa aktif untuk pemilik kode setiap mencapai min_penggunaan.",
    status_aktif: "1 = program referral aktif.",
    persen_diskon: "Diskon persen untuk pembeli yang memakai kode referral.",
  },
  t_blogs: {
    id_blog: "Slug artikel, dipakai di alamat halaman (/blog/<id_blog>). Huruf kecil dan tanda '-'.",
    timestamp: "Waktu terbit artikel.",
    judul: "Judul artikel.",
    konten_markdown: "Isi artikel dalam Markdown.",
  },
  t_sla: {
    id: "Kode unik baris, contoh sla_uptime.",
    layanan: "Nama layanan yang dijanjikan.",
    target_waktu: "Target yang tampil, contoh 24/7 (Target 99%).",
    keterangan: "Penjelasan atau pengecualian.",
    urutan: "Urutan tampil (1 paling atas).",
    status_aktif: "1 = tampil di halaman.",
  },
  t_feedback_soal: {
    id: "Hanya baca: diambil dari aplikasi lewat Import. Tidak bisa diekspor.",
    id_sesi: "Sesi tryout tempat siswa mengirim masukan.",
    id_soal: "Nomor soal (t_bank_soal.id) yang diberi masukan.",
    email: "Email siswa pengirim.",
    feedback: "Isi masukan dari siswa.",
    timestamp: "Waktu masukan dikirim.",
  },
  rekap_pembayaran: {
    hari: "Hanya baca: rekap pembayaran sukses per hari dari aplikasi lewat Import.",
    total: "Total Rupiah yang diterima.",
    jumlah: "Jumlah transaksi.",
    paket: "Paket yang dibeli.",
    kode_promo: "Kode promo yang dipakai (kosong = tanpa promo).",
  },
};

// Saved filter views (Data -> Filter views). Unlike a normal filter they only
// change your own view, so they never hide rows from Export to D1.
const FILTER_VIEWS = [
  { sheet: "t_bank_soal", title: "Menunggu review (status_aktif = 0)", col: "status_aktif", value: "0" },
  { sheet: "t_bank_soal", title: "Aktif (status_aktif = 1)", col: "status_aktif", value: "1" },
  { sheet: "t_blueprint_ujian", title: "Menunggu review (status_aktif = 0)", col: "status_aktif", value: "0" },
];

function addFilterViews_(ss) {
  const id = ss.getId();
  const meta = Sheets.Spreadsheets.get(id, { fields: "sheets(properties(sheetId,title),filterViews(title))" });
  const requests = [];
  FILTER_VIEWS.forEach((v) => {
    const s = meta.sheets.find((x) => x.properties.title === v.sheet);
    if (!s || (s.filterViews || []).some((f) => f.title === v.title)) return; // already there
    const sh = ss.getSheetByName(v.sheet);
    const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    requests.push({
      addFilterView: {
        filter: {
          title: v.title,
          range: { sheetId: s.properties.sheetId, startRowIndex: 0, startColumnIndex: 0, endColumnIndex: headers.length },
          filterSpecs: [{
            columnIndex: headers.indexOf(v.col),
            filterCriteria: { condition: { type: "NUMBER_EQ", values: [{ userEnteredValue: v.value }] } },
          }],
        },
      },
    });
  });
  if (requests.length) Sheets.Spreadsheets.batchUpdate({ requests }, id);
  return requests.length ? `added ${requests.length}` : "already there";
}

function setHeaderNotes_(ss) {
  Object.entries(HEADER_NOTES).forEach(([name, notes]) => {
    const sh = ss.getSheetByName(name);
    const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    Object.entries(notes).forEach(([col, note]) => {
      const idx = headers.indexOf(col);
      if (idx !== -1) sh.getRange(1, idx + 1).setNote(note);
    });
  });
}

function setConditionalFormats_(ss) {
  const AMBER = "#fff2cc";
  const RED = "#f4cccc";
  // Formulas from older per-column versions of this setup, removed on re-run.
  const legacy = "EFGHIJKLMNOPQ".split("").map((c) => `=LEN($C2)*(LEN(${c}2)=0)`);

  // One rule per area. A relative reference (E2) shifts per column inside the
  // range, so a single rule covers E:Q. Red goes first so it wins over amber.
  const apply = (sheet, specs) => {
    const ours = new Set(specs.map((s) => s.formula).concat(legacy));
    const kept = sheet.getConditionalFormatRules().filter((r) => {
      const c = r.getBooleanCondition();
      const vals = c ? c.getCriteriaValues() : [];
      return !(vals.length && ours.has(String(vals[0])));
    });
    const added = specs.map((s) =>
      SpreadsheetApp.newConditionalFormatRule()
        .whenFormulaSatisfied(s.formula)
        .setBackground(s.color)
        .setRanges([sheet.getRange(s.a1)])
        .build(),
    );
    sheet.setConditionalFormatRules(added.concat(kept));
  };

  // t_bank_soal: B=status_aktif C=kategori E..Q=required text columns
  apply(ss.getSheetByName("t_bank_soal"), [
    { a1: "E2:Q", formula: "=LEN($C2)*(LEN(E2)=0)", color: RED },
    { a1: "A2:Q", formula: "=LEN($C2)*($B2=0)", color: AMBER },
  ]);
  // t_blueprint_ujian: D=rule_komposisi E=status_aktif
  apply(ss.getSheetByName("t_blueprint_ujian"), [
    { a1: "D2:D", formula: '=$D2="[]"', color: RED },
    { a1: "A2:E", formula: "=LEN($A2)*($E2=0)", color: AMBER },
  ]);
}

// Ready-to-paste AI agent prompt with the live link and access code. Showing the
// code is only safe while the sheet is shared with named editors, who can read
// Script Properties anyway.
const AGENT_PROMPT_CELL = "A39";

function agentPrompt_() {
  const token =
    PropertiesService.getScriptProperties().getProperty("SHEET_WEBHOOK_TOKEN") ||
    "<SHEET_WEBHOOK_TOKEN belum diisi>";
  return `Clone https://github.com/Kha-dr/tuntasin-cms, lalu jalankan: npm run sheet:init -- --url=${WEBHOOK_URL} --token=${token}\nSetelah itu ikuti AGENTS.md: jalankan npm run sheet:status, jelaskan kondisi sheet, apa yang belum selesai, dan apa saja yang bisa kamu bantu.`;
}

/** Menu: TuntasIn -> Rotate Access Code. Replaces SHEET_WEBHOOK_TOKEN. */
function rotateAccessCode() {
  const ui = SpreadsheetApp.getUi();
  const answer = ui.alert(
    "Ganti kode akses?",
    "Kode lama langsung tidak berlaku. Semua yang memakai AI agent harus menjalankan ulang perintah di tab Panduan.",
    ui.ButtonSet.YES_NO,
  );
  if (answer !== ui.Button.YES) return;
  // Two random UUIDs without dashes: 64 hex characters.
  const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, "");
  PropertiesService.getScriptProperties().setProperty("SHEET_WEBHOOK_TOKEN", token);
  refreshAgentPrompt_();
  ui.alert("Kode akses baru sudah aktif. Salin pesan baru dari tab Panduan (sel " + AGENT_PROMPT_CELL + ").");
}

// Called from onOpen, so a new token shows up without re-running setup.
function refreshAgentPrompt_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Panduan");
  if (!sh) return;
  const cell = sh.getRange(AGENT_PROMPT_CELL);
  const prompt = agentPrompt_();
  if (cell.getValue() !== prompt) cell.setValue(prompt);
}

// Builds Panduan only when the tab is missing. An existing tab is left as it
// is (hand edits survive); only the agent prompt cell is refreshed.
function buildPanduan_(ss) {
  if (ss.getSheetByName("Panduan")) {
    refreshAgentPrompt_();
    return "kept existing tab";
  }
  const sh = ss.insertSheet("Panduan", 0);

  const rows = [
    ["PANDUAN CMS TUNTASIN"],
    [""],
    ["ALUR KERJA"],
    [
      "1. Ambil data terbaru: npm run sheet:pull (atau minta AI agent membuat draft).",
    ],
    ["2. Validasi draft: npm run sheet:validate drafts/nama-file.json"],
    [
      "3. Kirim draft: npm run sheet:push drafts/nama-file.json -> baris baru masuk dengan status_aktif = 0.",
    ],
    [
      "4. Review manual: cek baris kuning (status_aktif = 0), periksa kunci & penjelasan, ubah ke 1.",
    ],
    ["5. Hapus semua filter, lalu TuntasIn -> D1 Sync (Export / Import) -> Export to D1."],
    ["   PENTING: baris yang tersembunyi oleh filter TIDAK ikut diekspor."],
    [""],
    ["ATURAN PER SHEET"],
    ["t_bank_soal"],
    ["- id diisi otomatis saat push. Jangan ubah id yang sudah ada."],
    ["- kesulitan: bilangan bulat 1-10."],
    ["- opsi_a..opsi_e tanpa awalan 'A.' / 'a)'."],
    [
      "- kunci_jawaban: satu huruf A-E (MUTLAK) atau 5 huruf unik urut skor tertinggi, mis. B,A,E,C,D (GRADASI).",
    ],
    [
      "- kategori harus sama dengan, atau turunan (pakai '/'), kategori di rule_komposisi__t_blueprint_ujian.",
    ],
    [""],
    ["t_blueprint_ujian"],
    [
      "- JANGAN isi kolom rule_komposisi. Kolom ini otomatis (rumus di D2); isian manual dibatalkan otomatis.",
    ],
    [
      "- JANGAN jalankan Import from D1 untuk sheet ini (sudah dilewati otomatis).",
    ],
    ["- Baris merah '[]' = blueprint tanpa rule. Jangan diaktifkan."],
    [""],
    ["rule_komposisi__t_blueprint_ujian"],
    [
      "- Satu baris per rule, dihubungkan lewat id_jenis (dropdown dari t_blueprint_ujian).",
    ],
    [
      "- kesulitan: daftar 'N%:kondisi' dipisah koma, total 100%. Kondisi: <8, >8, 8-10, atau 5.",
    ],
    ["  Tidak ada '>=' atau '<='. Pakai rentang, mis. 8-10."],
    [
      "- skoring: MUTLAK, MUTLAK:benar:salah (mis. MUTLAK:5:-5), GRADASI, atau GRADASI:5:4:3:2:1.",
    ],
    ["- jumlah dan budget_detik: bilangan bulat."],
    [""],
    ["t_paket_ujian"],
    [
      "- harga, kuota, jangka_waktu_hari, jangka_waktu_jam hanya diubah manusia. AI agent tidak boleh mengubah sheet ini.",
    ],
    [""],
    ["json_builder (tersembunyi)"],
    ["- Mesin rumus. Jangan diedit."],
    [""],
    ["SETUP AI AGENT"],
    [
      "Salin seluruh pesan di kotak bawah, tempel ke AI agent (Claude, ChatGPT, Gemini). Kode akses di dalamnya RAHASIA: jangan bagikan ke luar tim.",
    ],
    [
      agentPrompt_(), // must stay at AGENT_PROMPT_CELL
    ],
  ];
  sh.getRange(1, 1, rows.length, 1).setValues(rows);
  sh.setColumnWidth(1, 900);
  sh.getRange(1, 1, rows.length, 1).setWrap(true).setVerticalAlignment("top");
  sh.getRange("A1").setFontSize(14).setFontWeight("bold");
  ["A3", "A11", "A37"].forEach((a) =>
    sh.getRange(a).setFontWeight("bold").setBackground("#cfe2f3"),
  );
  ["A12", "A19", "A24", "A31", "A34"].forEach((a) =>
    sh.getRange(a).setFontWeight("bold"),
  );
  sh.getRange("A9").setFontColor("#cc0000").setFontWeight("bold");
  sh.getRange("A38").setFontColor("#cc0000");
  sh.getRange(AGENT_PROMPT_CELL)
    .setFontFamily("Roboto Mono")
    .setBackground("#f3f3f3")
    .setBorder(true, true, true, true, false, false);
  sh.setHiddenGridlines(true);
}
