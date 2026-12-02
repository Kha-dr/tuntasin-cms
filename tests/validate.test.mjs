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
    "segera_hadir",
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
    segera_hadir: 0,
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
  it("only warns when an active section has fewer active questions than jumlah, rejects an empty one", () => {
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
    assert.deepEqual(result.errors, []);
    assert.ok(
      result.warnings.some((e) => e.includes("needs 4 questions, only 2 active")),
      `Expected short-session warning, got: ${JSON.stringify(result.warnings)}`,
    );

    const empty = validate(makeSnapshot({ soal: [makeSoal(1, { status_aktif: 0 })] }));
    assert.ok(
      empty.errors.some((e) => e.includes("has no active questions")),
      `Expected empty-section error, got: ${JSON.stringify(empty.errors)}`,
    );
  });

  it("only warns when a difficulty band has have < need (the app fills it from other levels)", () => {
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
    assert.deepEqual(result.errors, []);
    assert.ok(
      result.warnings.some((e) => e.includes("band 50%:<5 needs 2, only 1 active")),
      `Expected difficulty band shortage warning, got: ${JSON.stringify(result.warnings)}`,
    );
  });

  it("does not require an exact 1:1 match for fixed_questions", () => {
    for (const n of [3, 5]) {
      const soal = Array.from({ length: n }, (_, k) => makeSoal(k + 1, { kesulitan: k % 2 ? 7 : 2 }));
      const result = validate(makeSnapshot({ blueprints: [makeBlueprint({ status_aktif: 1, fixed_questions: 1 })], soal }));
      assert.ok(!result.errors.some((e) => e.includes("1:1")), `n=${n}: ${JSON.stringify(result.errors)}`);
    }
  });

  it("validates 0/1 flags for new, fixed_questions, segera_hadir, free_trial, featured, and subscriber_only", () => {
    const flags = [
      "new",
      "fixed_questions",
      "segera_hadir",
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
    it("rejects t_bank_soal update without allowStatus (implicit status_aktif=0) when an active section becomes empty", () => {
      const snapshot = makeSnapshot({ soal: [makeSoal(1, { kesulitan: 2 })] });
      const result = validate(snapshot, {
        updates: {
          [SOAL]: [
            { id: 1, set: { penjelasan_jawaban: "Revisi pembahasan" } },
          ],
        },
      });
      assert.ok(
        result.errors.some((e) => e.includes("has no active questions")),
        `Expected blocking error for implicit status_aktif=0, got errors=${JSON.stringify(result.errors)} warnings=${JSON.stringify(result.warnings)}`,
      );
    });

    it("allows kategori and kesulitan changes on a fixed_questions paket while the section keeps questions", () => {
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
      assert.deepEqual(katChange.errors, []);

      const kesChange = validate(snapshot, {
        updates: {
          [SOAL]: [
            { id: 1, allowStatus: true, set: { kesulitan: 7 } },
          ],
        },
      });
      assert.deepEqual(kesChange.errors, []);
    });

    it("allows activating an extra question on a fixed_questions paket", () => {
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
      assert.deepEqual(result.errors, []);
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
    it("blocks retiring only when an active section would be empty or fixed 1:1 breaks", () => {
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

      // A short band or total is allowed (shorter tryout / filled from other levels).
      assert.deepEqual(simulateRetire(spareEasySnapshot, ["4"]).issues, []);
      assert.deepEqual(simulateRetire(spareEasySnapshot, ["1", "2"]).issues, []);

      const totalFail = simulateRetire(spareEasySnapshot, ["1", "2", "3", "4", "5"]);
      assert.ok(
        totalFail.issues.some((i) => i.type === "total" && i.afterHave === 0),
        `Expected empty-section issue, got: ${JSON.stringify(totalFail.issues)}`,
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

    it("checkExportCapacity blocks exporting only when an active section is empty", () => {
      const shortSnap = makeSnapshot({
        soal: [makeSoal(1, { kesulitan: 2 }), makeSoal(2, { kesulitan: 6 }), makeSoal(3, { kesulitan: 8 })],
      });
      assert.deepEqual(checkExportCapacity(shortSnap, { tables: [SOAL] }).errors, []);
      const emptySnap = makeSnapshot({ soal: [makeSoal(1, { status_aktif: 0 })] });
      assert.ok(checkExportCapacity(emptySnap, { tables: [SOAL] }).errors.length > 0);

      const partialMissing = checkExportCapacity(makeSnapshot(), { tables: [SOAL], ids: ["999"] });
      assert.ok(partialMissing.errors.some((e) => e.includes("999")));
    });

    it("skips active stock checks when blueprint has segera_hadir = 1", () => {
      const comingSoonSnap = makeSnapshot({
        blueprints: [makeBlueprint({ status_aktif: 1, segera_hadir: 1 })],
        soal: [makeSoal(1, { status_aktif: 0 })],
      });
      assert.deepEqual(validate(comingSoonSnap).errors, []);
      assert.deepEqual(checkExportCapacity(comingSoonSnap, { tables: [SOAL, BLUEPRINT] }).errors, []);
      assert.deepEqual(simulateRetire(makeSnapshot({
        blueprints: [makeBlueprint({ status_aktif: 1, segera_hadir: 1 })],
        soal: [makeSoal(1, { status_aktif: 1 })],
      }), ["1"]).issues, []);
    });
  });
});
