/**
 * One plain-language sentence for the selected row of a config tab, shown in
 * the TuntasIn panel. Mirrors how the app reads these values (paymentService,
 * referralService, generateSession, scoring).
 */

const ID_MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

function rupiah_(n) {
  return "Rp" + Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function tanggal_(v, tz) {
  const d = v instanceof Date ? v : new Date(v);
  if (isNaN(d)) return String(v);
  const p = Utilities.formatDate(d, tz, "d|M|yyyy|HH:mm").split("|");
  return `${p[0]} ${ID_MONTHS[Number(p[1]) - 1]} ${p[2]} ${p[3]}`;
}

/** "100%:1-10" -> "semua tingkat kesulitan"; else "70% kesulitan di bawah 8, 30% kesulitan 8-10". */
function kesulitanText_(raw) {
  const s = String(raw || "").trim();
  if (!s) return "kesulitan belum diisi";
  if (/^100%:(1-10|0-10|<11|>0)$/.test(s)) return "semua tingkat kesulitan";
  return s.split(",").map((part) => {
    const m = part.trim().match(/^(\d+)%:(.+)$/);
    if (!m) return part.trim();
    const c = m[2].trim();
    const cond = /^<\d+$/.test(c) ? `di bawah ${c.slice(1)}` : /^>\d+$/.test(c) ? `di atas ${c.slice(1)}` : c;
    return `${m[1]}% kesulitan ${cond}`;
  }).join(", ");
}

/** MUTLAK:5:0 -> "benar 5, salah 0"; GRADASI -> "bertingkat 5, 4, 3, 2, 1". */
function skoringText_(raw) {
  const s = String(raw || "").trim();
  if (/^MUTLAK/.test(s)) {
    const p = s.split(":");
    return `benar ${p[1] || 5}, salah ${p[2] || 0}`;
  }
  if (/^GRADASI/.test(s)) {
    const p = s.split(":").slice(1);
    return `bertingkat ${(p.length ? p : [5, 4, 3, 2, 1]).join(", ")}`;
  }
  return s || "penilaian belum diisi";
}

const on_ = (v) => String(v).trim() === "1";

/** get(header) -> cell value of the selected row. Returns "" when there is nothing to say. */
function describeRow_(sheetName, get, ss) {
  const tz = ss.getSpreadsheetTimeZone();
  const num = (h) => Number(get(h)) || 0;

  if (sheetName === "t_paket_ujian") {
    const parts = [];
    if (num("kuota")) parts.push(`${num("kuota")} kali tryout`);
    const masa = [num("jangka_waktu_hari") ? `${num("jangka_waktu_hari")} hari` : "", num("jangka_waktu_jam") ? `${num("jangka_waktu_jam")} jam` : ""].filter(Boolean).join(" ");
    if (masa) parts.push(`akses ${masa}`);
    return `${get("nama_paket") || get("id_paket")}: ${rupiah_(get("harga"))}${parts.length ? `, ${parts.join(", ")}` : ""}. ` +
      `${on_(get("status_aktif")) ? "Paket aktif" : "Paket nonaktif"}${on_(get("featured")) ? ", Featured" : ""}.`;
  }

  if (sheetName === "t_promo") {
    const pct = num("persen_diskon");
    const nom = num("nominal_diskon");
    const off = pct && nom ? `${pct}% (maksimal ${rupiah_(nom)})` : pct ? `${pct}%` : nom ? rupiah_(nom) : "belum diisi";
    const pkg = !get("id_paket") || get("id_paket") === "*" ? "semua paket" : `paket ${get("id_paket")}`;
    const until = get("batas_waktu") ? `, berlaku sampai ${tanggal_(get("batas_waktu"), tz)}` : "";
    return `Kode ${String(get("kode_promo")).toUpperCase()}: potongan ${off} untuk ${pkg}${until}. ${on_(get("status_aktif")) ? "Aktif" : "Nonaktif"}.`;
  }

  if (sheetName === "t_referral_config") {
    const pct = num("persen_diskon");
    const nom = num("nominal_diskon");
    const off = pct && nom ? `${pct}% (maksimal ${rupiah_(nom)})` : pct ? `${pct}%` : nom ? rupiah_(nom) : "tanpa potongan";
    const bonus = [num("bonus_kuota") ? `${num("bonus_kuota")} kuota tryout` : "", num("bonus_hari") ? `${num("bonus_hari")} hari akses` : ""].filter(Boolean).join(" dan ") || "tanpa bonus";
    return `Teman yang memakai kode referral dapat potongan ${off}. Setiap ${Math.max(1, num("min_penggunaan") || 5)} kali kode dipakai, pemilik kode dapat ${bonus}. ${on_(get("status_aktif")) ? "Program aktif" : "Program nonaktif"}.`;
  }

  if (sheetName === "t_archetype_rules") {
    const order = get("urutan") || "100";
    const conds = [];
    if (get("min_accuracy") || get("max_accuracy")) conds.push(`akurasi ${get("min_accuracy") || "0"}–${get("max_accuracy") || "100"}%`);
    if (get("min_efficiency") || get("max_efficiency")) conds.push(`efisiensi ${get("min_efficiency") || "0"}–${get("max_efficiency") || "∞"}`);
    if (get("min_avg_views") || get("max_avg_views")) conds.push(`dilihat ${get("min_avg_views") || "0"}–${get("max_avg_views") || "∞"}x`);
    let firstName = get("id");
    let count = 0;
    try {
      const arr = JSON.parse(get("variants_json") || "[]");
      if (Array.isArray(arr) && arr.length) {
        count = arr.length;
        firstName = arr[0].name || firstName;
      }
    } catch (e) {}
    return `Urutan #${order} · ${firstName}${count > 1 ? ` (+${count - 1} variasi)` : ""}: ${conds.length ? conds.join(", ") : "aturan bawaan/default"}. ${on_(get("status_aktif")) ? "Aktif" : "Nonaktif"}.`;
  }

  if (sheetName === "t_insight_rules") {
    const order = get("urutan") || "100";
    const mode = get("mode") || "ALL";
    const condType = get("condition_type") || "threshold";
    const conds = [`mode ${mode}`, `kondisi ${condType}`];
    if (get("min_ratio") || get("max_ratio")) conds.push(`rasio ${get("min_ratio") || "0"}–${get("max_ratio") || "∞"}x`);
    if (get("min_score_pct") || get("max_score_pct")) conds.push(`skor ${get("min_score_pct") || "0"}–${get("max_score_pct") || "100"}%`);
    let count = 0;
    try {
      const arr = JSON.parse(get("variants_json") || "[]");
      if (Array.isArray(arr)) count = arr.length;
    } catch (e) {}
    return `Urutan #${order} · ${get("icon") || ""} ${get("id")} (${conds.join(", ")}), ${count} variasi pesan. ${on_(get("status_aktif")) ? "Aktif" : "Nonaktif"}.`;
  }

  if (sheetName === "t_feedback_soal") {
    const when = get("timestamp") ? ` pada ${tanggal_(get("timestamp"), tz)}` : "";
    return `Laporan untuk soal ${get("id_soal")}${when}: "${String(get("feedback")).slice(0, 200)}"`;
  }

  if (sheetName === "rule_komposisi__t_blueprint_ujian") {
    return `Paket ${get("id_jenis")} mengambil ${num("jumlah")} soal dari kategori ${get("kategori")}, ${kesulitanText_(get("kesulitan"))}, ` +
      `penilaian ${skoringText_(get("skoring"))}.`;
  }

  if (sheetName === "t_blueprint_ujian") {
    const id = String(get("id_jenis")).trim();
    const rules = readTable_(getTab_(ss, "rule_komposisi__t_blueprint_ujian")).rows.filter((r) => String(r.id_jenis).trim() === id);
    const total = rules.reduce((a, r) => a + (Number(r.jumlah) || 0), 0);
    const flags = [
      on_(get("status_aktif")) ? "Paket aktif" : "Paket nonaktif",
      on_(get("segera_hadir")) ? "Segera Hadir" : "",
      on_(get("new")) ? "Baru" : "",
      on_(get("free_trial")) ? "Free trial" : "",
      on_(get("subscriber_only")) ? "Latihan singkat" : "",
      on_(get("featured")) ? "Direkomendasikan" : "",
      on_(get("fixed_questions")) ? "Soal tetap" : "",
    ].filter(Boolean).join(", ");
    const parts = rules.length ? `${rules.length} bagian, ${total} soal` : "belum ada bagian soal";
    return `${get("nama_ujian") || id}: ${Math.round(num("durasi_detik") / 60)} menit, ${parts}. ${flags}.`;
  }
  return "";
}
