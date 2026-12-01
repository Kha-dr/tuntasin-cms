import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  validate,
  simulateRetire,
  checkExportCapacity,
  SOAL,
  BLUEPRINT,
  RULE,
  PAKET,
} from "../cli/validate.mjs";

const HEADERS = {
  [BLUEPRINT]: [
    "id_jenis",
    "nama_ujian",
    "durasi_detik",
    "rule_komposisi",
    "status_aktif",
    "free_trial",
    "featured",
    "subscriber_only",
    "new",
    "fixed_questions",
  ],
  [RULE]: [
    "id_jenis",
    "kategori",
    "jumlah",
    "budget_detik",
    "kesulitan",
    "skoring",
  ],
  [SOAL]: [
    "id",
    "kategori",
    "kesulitan",
    "soal",
    "opsi_a",
    "opsi_b",
    "opsi_c",
    "opsi_d",
    "opsi_e",
    "kunci_jawaban",
    "penjelasan_jawaban",
    "alasan_a",
    "alasan_b",
    "alasan_c",
    "alasan_d",
    "alasan_e",
    "status_aktif",
  ],
  [PAKET]: [
    "id_paket",
    "nama_paket",
    "harga",
    "kuota",
    "jangka_waktu_hari",
    "jangka_waktu_jam",
    "featured",
  ],
  t_blogs: ["id_blog", "judul", "konten", "timestamp", "status_aktif"],
};

function makeSoal(id, overrides = {}) {
  const letters = ["A", "B", "C", "D", "E"];
  return {
    _row: id + 1,
    id,
    kategori: "TWK/Nasionalisme",
    kesulitan: 3,
    soal: `Pertanyaan contoh nomor ${id}?`,
    opsi_a: `Opsi A ${id}`,
    opsi_b: `Opsi B ${id}`,
    opsi_c: `Opsi C ${id}`,
    opsi_d: `Opsi D ${id}`,
    opsi_e: `Opsi E ${id}`,
    kunci_jawaban: letters[(id - 1) % letters.length],
    penjelasan_jawaban: `Penjelasan soal ${id}`,
    alasan_a: `Alasan A ${id}`,
    alasan_b: `Alasan B ${id}`,
    alasan_c: `Alasan C ${id}`,
    alasan_d: `Alasan D ${id}`,
    alasan_e: `Alasan E ${id}`,
    status_aktif: 1,
    ...overrides,
  };
}

function makeBlueprint(overrides = {}) {
  return {
    _row: 2,
    id_jenis: "TO-1",
    nama_ujian: "Tryout SKD 1",
    durasi_detik: 6000,
    rule_komposisi: "[]",
    status_aktif: 1,
    free_trial: 0,
    featured: 0,
    subscriber_only: 0,
    new: 0,
    fixed_questions: 0,
    ...overrides,
  };
}

function makeRule(overrides = {}) {
  return {
    _row: 2,
    id_jenis: "TO-1",
    kategori: "TWK",
    jumlah: 4,
    budget_detik: 45,
    kesulitan: "50%:<5,50%:5-10",
    skoring: "MUTLAK:5:0",
    ...overrides,
  };
}

function makePaket(overrides = {}) {
  return {
    _row: 2,
    id_paket: "PKT-1",
    nama_paket: "Paket Hemat",
    harga: 25000,
    kuota: 3,
    jangka_waktu_hari: 30,
    jangka_waktu_jam: 0,
    featured: 1,
    ...overrides,
  };
}

function makeBlog(overrides = {}) {
  return {
    _row: 2,
    id_blog: "BLOG-1",
    judul: "Strategi Mengerjakan SKD",
    konten: "# Strategi\n\n![cover](https://example.com/cover.png)\n\nIsi artikel.",
    timestamp: "2026-12-01",
    status_aktif: 1,
    ...overrides,
  };
}

function makeSnapshot({
  blueprints = [makeBlueprint()],
  rules = [makeRule()],
  soal = [
    makeSoal(1, { kesulitan: 2 }),
    makeSoal(2, { kesulitan: 4 }),
    makeSoal(3, { kesulitan: 6 }),
    makeSoal(4, { kesulitan: 8 }),
  ],
  pakets = [makePaket()],
  blogs = [makeBlog()],
} = {}) {
  return {
    sheets: {
      [BLUEPRINT]: { headers: HEADERS[BLUEPRINT], rows: blueprints },
      [RULE]: { headers: HEADERS[RULE], rows: rules },
      [SOAL]: { headers: HEADERS[SOAL], rows: soal },
      [PAKET]: { headers: HEADERS[PAKET], rows: pakets },
      t_blogs: { headers: HEADERS.t_blogs, rows: blogs },
    },
  };
}

describe("CMS validator", () => {
  it("rejects active t_blueprint_ujian when active t_bank_soal count is less than jumlah", () => {
    const snapshot = makeSnapshot({
      blueprints: [makeBlueprint({ status_aktif: 1 })],
      rules: [makeRule({ jumlah: 4 })],
      soal: [
        makeSoal(1, { kesulitan: 2, status_aktif: 1 }),
        makeSoal(2, { kesulitan: 6, status_aktif: 1 }),
        makeSoal(3, { kesulitan: 3, status_aktif: 0 }),
        makeSoal(4, { kesulitan: 7, status_aktif: 0 }),
      ],
    });

    const result = validate(snapshot);
    assert.ok(
      result.errors.some((e) =>
        e.includes('needs 4 questions, only 2 active'),
      ),
      `Expected short-session error, got: ${JSON.stringify(result.errors)}`,
    );
  });

  it("rejects active t_blueprint_ujian when a difficulty band has have < need", () => {
    const snapshot = makeSnapshot({
      blueprints: [makeBlueprint({ status_aktif: 1 })],
      rules: [makeRule({ jumlah: 4, kesulitan: "50%:<5,50%:5-10" })],
      soal: [
        makeSoal(1, { kesulitan: 3 }),
        makeSoal(2, { kesulitan: 6 }),
        makeSoal(3, { kesulitan: 7 }),
        makeSoal(4, { kesulitan: 8 }),
      ],
    });

    const result = validate(snapshot);
    assert.ok(
      result.errors.some((e) =>
        e.includes("band 50%:<5 needs 2, only 1 active"),
      ),
      `Expected difficulty band shortage error, got: ${JSON.stringify(result.errors)}`,
    );
  });

  describe("fixed_questions = 1 and status_aktif = 1 (exact 1:1 enforcement)", () => {
    it("rejects when active t_bank_soal count < jumlah", () => {
      const snapshot = makeSnapshot({
        blueprints: [makeBlueprint({ status_aktif: 1, fixed_questions: 1 })],
        rules: [makeRule({ jumlah: 4 })],
        soal: [
          makeSoal(1, { kesulitan: 2 }),
          makeSoal(2, { kesulitan: 4 }),
          makeSoal(3, { kesulitan: 6 }),
        ],
      });

      const result = validate(snapshot);
      assert.ok(
        result.errors.some((e) =>
          e.includes("requires exact 1:1 (4 questions), found 3 active"),
        ),
        `Expected exact 1:1 count < jumlah error, got: ${JSON.stringify(result.errors)}`,
      );
    });

    it("rejects when active t_bank_soal count > jumlah", () => {
      const snapshot = makeSnapshot({
        blueprints: [makeBlueprint({ status_aktif: 1, fixed_questions: 1 })],
        rules: [makeRule({ jumlah: 4 })],
        soal: [
          makeSoal(1, { kesulitan: 2 }),
          makeSoal(2, { kesulitan: 4 }),
          makeSoal(3, { kesulitan: 6 }),
          makeSoal(4, { kesulitan: 8 }),
          makeSoal(5, { kesulitan: 9 }),
        ],
      });

      const result = validate(snapshot);
      assert.ok(
        result.errors.some((e) =>
          e.includes("requires exact 1:1 (4 questions), found 5 active"),
        ),
        `Expected exact 1:1 count > jumlah error, got: ${JSON.stringify(result.errors)}`,
      );
    });

    it("rejects when difficulty band has have < need or have > need even if total count matches", () => {
      const snapshot = makeSnapshot({
        blueprints: [makeBlueprint({ status_aktif: 1, fixed_questions: 1 })],
        rules: [makeRule({ jumlah: 4, kesulitan: "50%:<5,50%:5-10" })],
        soal: [
          makeSoal(1, { kesulitan: 2 }),
          makeSoal(2, { kesulitan: 3 }),
          makeSoal(3, { kesulitan: 4 }),
          makeSoal(4, { kesulitan: 8 }),
        ],
      });

      const result = validate(snapshot);
      assert.ok(
        result.errors.some((e) =>
          e.includes("band 50%:<5 requires exact 1:1 (2), found 3 active"),
        ),
        `Expected band > need error, got: ${JSON.stringify(result.errors)}`,
      );
      assert.ok(
        result.errors.some((e) =>
          e.includes("band 50%:5-10 requires exact 1:1 (2), found 1 active"),
        ),
        `Expected band < need error, got: ${JSON.stringify(result.errors)}`,
      );
    });
  });

  it("validates 0/1 flags for new, fixed_questions, free_trial, featured, and subscriber_only", () => {
    const flags = [
      "new",
      "fixed_questions",
      "free_trial",
      "featured",
      "subscriber_only",
    ];

    for (const flag of flags) {
      for (const badValue of ["2", "-1", "TRUE", "yes"]) {
        const snapshot = makeSnapshot({
          blueprints: [makeBlueprint({ [flag]: badValue })],
        });
        const result = validate(snapshot);
        assert.ok(
          result.errors.some((e) => e.includes(`${flag} must be 0 or 1`)),
          `Expected "${flag}" with value "${badValue}" to be rejected, got: ${JSON.stringify(result.errors)}`,
        );
      }
    }
  });

  it("rejects t_paket_ujian.kuota < 1 (0 or negative)", () => {
    for (const badKuota of [0, -1, -5]) {
      const snapshot = makeSnapshot({
        pakets: [makePaket({ kuota: badKuota })],
      });
      const result = validate(snapshot);
      assert.ok(
        result.errors.some((e) => e.includes("kuota must be an integer >= 1")),
        `Expected kuota=${badKuota} to be rejected, got: ${JSON.stringify(result.errors)}`,
      );
    }
  });

  it("rejects t_bank_soal MUTLAK vs GRADASI kunci_jawaban mismatch with rule skoring", () => {
    const mutlakRuleGradasiKey = makeSnapshot({
      rules: [makeRule({ skoring: "MUTLAK:5:0" })],
      soal: [
        makeSoal(1, { kesulitan: 2, kunci_jawaban: "A,B,C,D,E" }),
        makeSoal(2, { kesulitan: 4 }),
        makeSoal(3, { kesulitan: 6 }),
        makeSoal(4, { kesulitan: 8 }),
      ],
    });
    const res1 = validate(mutlakRuleGradasiKey);
    assert.ok(
      res1.errors.some((e) =>
        e.includes("kunci_jawaban is GRADASI style") &&
        e.includes("scored MUTLAK"),
      ),
      `Expected GRADASI-on-MUTLAK error, got: ${JSON.stringify(res1.errors)}`,
    );

    const gradasiRuleMutlakKey = makeSnapshot({
      rules: [makeRule({ skoring: "GRADASI:5:4:3:2:1" })],
      soal: [
        makeSoal(1, { kesulitan: 2, kunci_jawaban: "A" }),
        makeSoal(2, { kesulitan: 4, kunci_jawaban: "B,A,C,D,E" }),
        makeSoal(3, { kesulitan: 6, kunci_jawaban: "C,B,A,D,E" }),
        makeSoal(4, { kesulitan: 8, kunci_jawaban: "D,C,B,A,E" }),
      ],
    });
    const res2 = validate(gradasiRuleMutlakKey);
    assert.ok(
      res2.errors.some((e) =>
        e.includes("kunci_jawaban is MUTLAK style") &&
        e.includes("scored GRADASI"),
      ),
      `Expected MUTLAK-on-GRADASI error, got: ${JSON.stringify(res2.errors)}`,
    );
  });

  it("passes cleanly with valid blueprint, exact 1:1 fixed_questions, valid t_paket_ujian, and valid t_blogs", () => {
    const snapshot = makeSnapshot({
      blueprints: [
        makeBlueprint({
          status_aktif: 1,
          fixed_questions: 1,
          free_trial: 1,
          featured: 1,
          subscriber_only: 0,
          new: 1,
        }),
      ],
      rules: [makeRule({ jumlah: 4, kesulitan: "50%:<5,50%:5-10", skoring: "MUTLAK:5:0" })],
      soal: [
        makeSoal(1, { kesulitan: 2, kunci_jawaban: "A" }),
        makeSoal(2, { kesulitan: 4, kunci_jawaban: "B" }),
        makeSoal(3, { kesulitan: 6, kunci_jawaban: "C" }),
        makeSoal(4, { kesulitan: 8, kunci_jawaban: "D" }),
      ],
      pakets: [makePaket({ kuota: 1, featured: 1 })],
      blogs: [makeBlog()],
    });

    const result = validate(snapshot);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.warnings, []);
  });

  describe("drafts.updates stock-sufficiency guards", () => {
    it("rejects t_bank_soal update without allowStatus (implicit status_aktif=0) when active blueprint becomes short", () => {
      const snapshot = makeSnapshot();
      const result = validate(snapshot, {
        updates: {
          [SOAL]: [
            { id: 1, set: { penjelasan_jawaban: "Revisi pembahasan" } },
          ],
        },
      });
      assert.ok(
        result.errors.some((e) => e.includes('needs 4 questions, only 3 active')),
        `Expected blocking error for implicit status_aktif=0, got errors=${JSON.stringify(result.errors)} warnings=${JSON.stringify(result.warnings)}`,
      );
    });

    it("rejects t_bank_soal update with allowStatus changing kategori or kesulitan when active blueprint fails band or 1:1", () => {
      const snapshot = makeSnapshot({
        blueprints: [makeBlueprint({ status_aktif: 1, fixed_questions: 1 })],
        rules: [makeRule({ jumlah: 4, kesulitan: "50%:<5,50%:5-10" })],
      });

      const katChange = validate(snapshot, {
        updates: {
          [SOAL]: [
            { id: 1, allowStatus: true, set: { kategori: "TIU/Analitis" } },
          ],
        },
      });
      assert.ok(
        katChange.errors.some((e) => e.includes("requires exact 1:1 (4 questions), found 3 active")),
        `Expected 1:1 error on kategori change, got: ${JSON.stringify(katChange.errors)}`,
      );

      const kesChange = validate(snapshot, {
        updates: {
          [SOAL]: [
            { id: 1, allowStatus: true, set: { kesulitan: 7 } },
          ],
        },
      });
      assert.ok(
        kesChange.errors.some((e) => e.includes("band 50%:<5 requires exact 1:1 (2), found 1 active")),
        `Expected 1:1 band shortage error on kesulitan change, got: ${JSON.stringify(kesChange.errors)}`,
      );
      assert.ok(
        kesChange.errors.some((e) => e.includes("band 50%:5-10 requires exact 1:1 (2), found 3 active")),
        `Expected 1:1 band excess error on kesulitan change, got: ${JSON.stringify(kesChange.errors)}`,
      );
    });

    it("rejects activating extra question via allowStatus when fixed_questions=1 is already 1:1", () => {
      const snapshot = makeSnapshot({
        blueprints: [makeBlueprint({ status_aktif: 1, fixed_questions: 1 })],
        rules: [makeRule({ jumlah: 4, kesulitan: "50%:<5,50%:5-10" })],
        soal: [
          makeSoal(1, { kesulitan: 2 }),
          makeSoal(2, { kesulitan: 4 }),
          makeSoal(3, { kesulitan: 6 }),
          makeSoal(4, { kesulitan: 8 }),
          makeSoal(5, { kesulitan: 3, status_aktif: 0 }),
        ],
      });
      const result = validate(snapshot, {
        updates: {
          [SOAL]: [{ id: 5, allowStatus: true, set: { status_aktif: 1 } }],
        },
      });
      assert.ok(
        result.errors.some((e) => e.includes("requires exact 1:1 (4 questions), found 5 active")),
        `Expected 1:1 excess error, got: ${JSON.stringify(result.errors)}`,
      );
    });

    it("does not block pushing new draft questions even when an existing active blueprint has pre-existing shortage", () => {
      const snapshot = makeSnapshot({
        soal: [
          makeSoal(1, { kesulitan: 2 }),
          makeSoal(2, { kesulitan: 6 }),
          makeSoal(3, { kesulitan: 8 }),
        ],
      });
      const result = validate(snapshot, {
        [SOAL]: [
          {
            kategori: "TWK/Nasionalisme",
            kesulitan: 3,
            soal: "Pertanyaan draft baru yang valid?",
            opsi_a: "Pilihan satu",
            opsi_b: "Pilihan dua",
            opsi_c: "Pilihan tiga",
            opsi_d: "Pilihan empat",
            opsi_e: "Pilihan lima",
            kunci_jawaban: "A",
            penjelasan_jawaban: "Pembahasan lengkap.",
            alasan_a: "Benar.",
            alasan_b: "Salah.",
            alasan_c: "Salah.",
            alasan_d: "Salah.",
            alasan_e: "Salah.",
          },
        ],
      });
      assert.deepEqual(result.errors, []);
      assert.ok(result.warnings.some((w) => w.includes("needs 4 questions, only 3 active")));
    });
  });

  describe("simulateRetire & checkExportCapacity", () => {
    it("blocks retiring active questions when active blueprint drops below total, band, or 1:1", () => {
      const spareEasySnapshot = makeSnapshot({
        soal: [
          makeSoal(1, { kesulitan: 2 }),
          makeSoal(2, { kesulitan: 3 }),
          makeSoal(3, { kesulitan: 4 }),
          makeSoal(4, { kesulitan: 6 }),
          makeSoal(5, { kesulitan: 8 }),
        ],
      });

      const okSpare = simulateRetire(spareEasySnapshot, ["1"]);
      assert.deepEqual(okSpare.unknownIds, []);
      assert.deepEqual(okSpare.issues, []);

      const bandFail = simulateRetire(spareEasySnapshot, ["4"]);
      assert.ok(
        bandFail.issues.some((i) => i.type === "band" && i.band === "50%:5-10" && i.afterHave === 1),
        `Expected band shortage issue, got: ${JSON.stringify(bandFail.issues)}`,
      );

      const totalFail = simulateRetire(spareEasySnapshot, ["1", "2"]);
      assert.ok(
        totalFail.issues.some((i) => i.type === "total" && i.afterHave === 3),
        `Expected total shortage issue, got: ${JSON.stringify(totalFail.issues)}`,
      );

      const fixedSnapshot = makeSnapshot({
        blueprints: [makeBlueprint({ status_aktif: 1, fixed_questions: 1 })],
        soal: [
          makeSoal(1, { kesulitan: 2 }),
          makeSoal(2, { kesulitan: 3 }),
          makeSoal(3, { kesulitan: 4 }),
          makeSoal(4, { kesulitan: 6 }),
          makeSoal(5, { kesulitan: 8 }),
        ],
      });
      // Retiring spare easy #1 brings 5 -> 4 (2 easy, 2 hard), fixing 1:1!
      const fixOneToOne = simulateRetire(fixedSnapshot, ["1"]);
      assert.deepEqual(fixOneToOne.issues, []);
    });

    it("rejects unknown question IDs in simulateRetire", () => {
      const res = simulateRetire(makeSnapshot(), ["999"]);
      assert.deepEqual(res.unknownIds, ["999"]);
    });

    it("checkExportCapacity blocks exporting when active blueprint in sheet is short or violates 1:1", () => {
      const shortSnap = makeSnapshot({
        soal: [makeSoal(1, { kesulitan: 2 }), makeSoal(2, { kesulitan: 6 }), makeSoal(3, { kesulitan: 8 })],
      });
      const fullRes = checkExportCapacity(shortSnap, { tables: [SOAL] });
      assert.ok(fullRes.errors.length > 0);

      const partialMissing = checkExportCapacity(makeSnapshot(), { tables: [SOAL], ids: ["999"] });
      assert.ok(partialMissing.errors.some((e) => e.includes("999")));
    });
  });
});
