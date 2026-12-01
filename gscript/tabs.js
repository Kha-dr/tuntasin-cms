/**
 * Tab names people see in the sheet. Code, the webhook API, the CLI and D1
 * keep using the table keys on the left; only the visible tab is renamed
 * (Setup does the rename). Lookups accept either name, so nothing breaks
 * before Setup has run. Change a name here, then run Setup.
 */
const TAB_NAMES = {
  t_bank_soal: "Bank Soal",
  t_blueprint_ujian: "Paket Tryout",
  rule_komposisi__t_blueprint_ujian: "Bagian Soal Paket",
  t_paket_ujian: "Harga Paket",
  t_promo: "Kode Promo",
  t_referral_config: "Aturan Referral",
  t_blogs: "Blog",
  t_sla: "Janji Layanan",
  t_archetype_rules: "Aturan Profil",
  t_insight_rules: "Aturan Insight",
  t_feedback_soal: "Laporan Soal",
  rekap_pembayaran: "Rekap Penjualan",
  akun_mencurigakan: "Akun Mencurigakan",
  log_perubahan: "Log Perubahan",
};

/** The tab for a key (new name first, old name as fallback). Non-keys are looked up as-is. */
function getTab_(ss, key) {
  return (TAB_NAMES[key] && ss.getSheetByName(TAB_NAMES[key])) || ss.getSheetByName(key);
}

/** Tab title -> key, so code can compare against keys whatever the tab is called. */
function tabKey_(title) {
  for (const k in TAB_NAMES) if (TAB_NAMES[k] === title) return k;
  return title;
}

/** Title to create a missing tab with. */
function tabTitle_(key) {
  return TAB_NAMES[key] || key;
}

/** Setup: renames old tabs to the names above. Formulas and links follow automatically. */
function renameTabs_(ss) {
  const done = [];
  Object.keys(TAB_NAMES).forEach((key) => {
    const old = ss.getSheetByName(key);
    if (old && !ss.getSheetByName(TAB_NAMES[key])) {
      old.setName(TAB_NAMES[key]);
      done.push(TAB_NAMES[key]);
    }
  });
  return done.length ? `renamed ${done.length}` : "already named";
}
