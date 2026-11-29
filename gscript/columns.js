/**
 * What each column is ("apa") and what changing it does in the app ("akibat").
 * One source for the header notes (Setup) and the TuntasIn panel, which shows
 * the column of the selected cell. Effects follow the app code: sessionService
 * (access, quota, free trial), paymentService (price, promo, quota, expiry),
 * referralService, scoring.
 */
const COLUMN_HELP = {
  t_bank_soal: {
    id: ["Nomor unik soal, diisi otomatis.", "Riwayat tryout pengguna menyimpan nomor ini. Jangan diubah atau dipakai ulang."],
    status_aktif: ["1 = aktif, 0 = belum aktif atau diarsipkan. Kosong otomatis 0.", "Hanya soal 1 yang bisa terpilih di tryout. Soal 0 tidak pernah muncul ke pengguna."],
    kategori: ["Kategori soal dengan '/', mis. SKD/TIU/Analitis.", "Paket tryout memilih soal lewat kategori ini. Kategori yang tidak dipakai paket mana pun = soal tidak pernah muncul."],
    kesulitan: ["Angka 1 (mudah) sampai 10 (sulit).", "Dipakai paket tryout untuk mengatur campuran soal mudah dan sulit."],
    soal: ["Teks pertanyaan. Boleh Markdown, rumus $...$, gambar SVG.", "Tampil persis seperti ini di halaman tryout."],
    opsi_a: ["Teks pilihan A, tanpa awalan 'A.'.", "Tampil sebagai pilihan A."],
    opsi_b: ["Teks pilihan B.", "Tampil sebagai pilihan B."],
    opsi_c: ["Teks pilihan C.", "Tampil sebagai pilihan C."],
    opsi_d: ["Teks pilihan D.", "Tampil sebagai pilihan D."],
    opsi_e: ["Teks pilihan E.", "Tampil sebagai pilihan E."],
    kunci_jawaban: ["Satu huruf (mis. C), atau 5 huruf urut skor untuk TKP (mis. B,A,E,C,D).", "Menentukan nilai pengguna. Kunci salah = nilai semua pengguna salah."],
    penjelasan_jawaban: ["Pembahasan soal.", "Tampil di halaman pembahasan setelah tryout. Kosong = tidak ada pembahasan."],
    alasan_a: ["Kenapa A benar atau salah. Opsi benar boleh '-'.", "Tampil di bawah pilihan A di halaman pembahasan."],
    alasan_b: ["Kenapa B benar atau salah.", "Tampil di bawah pilihan B di halaman pembahasan."],
    alasan_c: ["Kenapa C benar atau salah.", "Tampil di bawah pilihan C di halaman pembahasan."],
    alasan_d: ["Kenapa D benar atau salah.", "Tampil di bawah pilihan D di halaman pembahasan."],
    alasan_e: ["Kenapa E benar atau salah.", "Tampil di bawah pilihan E di halaman pembahasan."],
  },
  t_blueprint_ujian: {
    id_jenis: ["Kode unik paket tryout.", "Riwayat tryout pengguna menyimpan kode ini. Jangan diubah setelah dipakai."],
    nama_ujian: ["Nama paket tryout.", "Tampil ke pengguna di daftar tryout."],
    durasi_detik: ["Total waktu pengerjaan dalam detik (6000 = 100 menit).", "Timer tryout mulai dari angka ini. Waktu habis = tryout berhenti."],
    rule_komposisi: ["Otomatis dari bagian soal paket. Jangan diisi.", "Isian manual dibatalkan otomatis. '[]' = paket belum punya soal."],
    status_aktif: ["1 = aktif, 0 = nonaktif.", "Hanya paket aktif yang tampil dan bisa dikerjakan pengguna."],
    deskripsi: ["Ringkasan paket, boleh Markdown.", "Tampil di kartu dan halaman info tryout."],
    featured: ["1 = Featured.", "Paket disorot di dashboard pengguna."],
    subscriber_only: ["1 = latihan singkat (tidak memakai kuota).", "Bisa dikerjakan selama masa aktif. Pengguna yang hanya punya kuota tidak bisa memulainya, supaya kuotanya tidak habis untuk latihan pendek. Di aplikasi tampil sebagai Latihan Singkat."],
    free_trial: ["1 = bisa dicoba gratis.", "Pengguna dengan akun Google bisa mengerjakan tanpa kuota, satu kali saja untuk semua paket free trial."],
  },
  rule_komposisi__t_blueprint_ujian: {
    id_jenis: ["Paket tryout pemilik bagian ini.", "Bagian ini masuk ke paket tersebut."],
    kategori: ["Kategori soal yang diambil.", "Soal dengan kategori ini atau turunannya (pakai '/') ikut terpilih."],
    jumlah: ["Jumlah soal dari kategori ini.", "Kalau soal aktif kurang dari angka ini, tryout pengguna jadi lebih pendek."],
    kesulitan: ["Campuran kesulitan, mis. 70%:<8,30%:8-10.", "Mengatur porsi soal mudah dan sulit. Porsi yang kurang diisi soal tingkat lain."],
    budget_detik: ["Saran waktu per soal (Time Bank). Otomatis 20, kolom disembunyikan.", "Disimpan di sesi tryout. Saat ini belum tampil di halaman aplikasi."],
    skoring: ["Cara menilai: MUTLAK:benar:salah atau GRADASI (TKP).", "Menentukan nilai setiap jawaban pengguna."],
  },
  t_paket_ujian: {
    id_paket: ["Kode unik paket yang dijual.", "Dipakai Kode Promo (kolom id_paket) dan riwayat transaksi. Jangan diubah setelah ada pembeli."],
    nama_paket: ["Nama paket.", "Tampil di halaman pembelian."],
    harga: ["Harga dalam Rupiah, tanpa titik.", "Jumlah yang dibayar pembeli. Checkout langsung memakai harga baru setelah Kirim."],
    kuota: ["Jumlah tryout yang didapat pembeli.", "Ditambahkan ke kuota pembeli setelah bayar. Satu tryout memakai satu kuota jika tidak berlangganan."],
    jangka_waktu_hari: ["Masa langganan dalam hari.", "Selama langganan aktif, pengguna bisa tryout tanpa memakai kuota. Diperpanjang dari masa aktif yang tersisa."],
    jangka_waktu_jam: ["Tambahan masa langganan dalam jam.", "Dijumlahkan dengan hari."],
    deskripsi: ["Daftar fitur, satu baris = satu poin.", "Tampil sebagai poin di kartu paket."],
    featured: ["1 = Featured.", "Paket disorot sebagai rekomendasi di halaman harga. Sebaiknya satu paket saja."],
    status_aktif: ["1 = paket aktif, 0 = nonaktif.", "Hanya paket aktif yang tampil dan bisa dibeli."],
  },
  t_promo: {
    id: ["Nomor baris promo.", "Tidak tampil ke pembeli."],
    kode_promo: ["Kode yang diketik pembeli (huruf besar/kecil sama saja).", "Pembeli mendapat potongan saat bayar."],
    id_paket: ["Paket yang boleh memakai kode. Kosong atau * = semua paket.", "Kode ditolak untuk paket lain."],
    persen_diskon: ["Potongan persen dari harga.", "Kalau nominal_diskon juga diisi, yang dipakai potongan yang lebih kecil."],
    nominal_diskon: ["Potongan Rupiah.", "Kalau persen_diskon juga diisi, jadi batas maksimal potongan."],
    batas_waktu: ["Tanggal dan jam terakhir kode berlaku.", "Setelah lewat, pembeli melihat 'Kode promo sudah kadaluarsa'. Satu pembeli hanya sekali per periode."],
    status_aktif: ["1 = aktif, 0 = nonaktif.", "Kode nonaktif ditolak saat bayar."],
  },
  t_referral_config: {
    id: ["Selalu 1 (hanya satu baris).", "Baris lain diabaikan."],
    persen_diskon: ["Potongan persen untuk teman yang memakai kode referral.", "Kalau nominal_diskon juga diisi, yang dipakai potongan yang lebih kecil."],
    nominal_diskon: ["Potongan Rupiah untuk teman yang memakai kode referral.", "Dipakai saat teman membayar."],
    min_penggunaan: ["Berapa kali kode dipakai sebelum pemilik kode dapat bonus (minimal 1).", "Bonus diberikan setiap kelipatan angka ini."],
    bonus_kuota: ["Bonus kuota tryout untuk pemilik kode.", "Ditambahkan ke kuota pemilik kode setiap mencapai min_penggunaan."],
    bonus_hari: ["Bonus hari langganan untuk pemilik kode.", "Masa langganan pemilik kode diperpanjang."],
    status_aktif: ["1 = program aktif, 0 = nonaktif.", "Nonaktif = kode referral tidak memberi potongan maupun bonus."],
  },
  t_blogs: {
    id_blog: ["Alamat artikel (/blog/<id_blog>), huruf kecil dan '-'.", "Mengubahnya membuat tautan lama rusak."],
    timestamp: ["Waktu terbit.", "Tanggal yang tampil dan urutan artikel."],
    judul: ["Judul artikel.", "Tampil di daftar dan halaman artikel."],
    konten_markdown: ["Isi artikel dalam Markdown.", "Tampil di halaman artikel. Pembaca yang login bisa baru melihatnya setelah 7 hari."],
  },
  t_sla: {
    id: ["Kode unik baris, mis. sla_uptime.", "Tidak tampil."],
    layanan: ["Nama layanan.", "Tampil di halaman kebijakan."],
    target_waktu: ["Target yang dijanjikan, mis. 1x24 jam kerja.", "Tampil di halaman kebijakan."],
    keterangan: ["Penjelasan atau pengecualian.", "Tampil di bawah target."],
    urutan: ["Posisi, 1 paling atas.", "Mengatur urutan tampil."],
    status_aktif: ["1 = tampil, 0 = disembunyikan.", "Baris 0 tidak tampil."],
  },
  t_feedback_soal: {
    id: ["Nomor laporan.", "Hanya dibaca. Diambil dari aplikasi, tidak dikirim balik."],
    id_sesi: ["Sesi tryout tempat laporan dikirim.", "Hanya dibaca."],
    id_soal: ["Soal yang dilaporkan.", "Klik untuk melompat ke soalnya."],
    email: ["Email pengirim laporan.", "Hanya dibaca. Data pribadi: jangan dibagikan."],
    feedback: ["Isi laporan pengguna.", "Hanya dibaca."],
    timestamp: ["Waktu laporan dikirim.", "Hanya dibaca."],
  },
  rekap_pembayaran: {
    hari: ["Tanggal.", "Hanya dibaca. Diambil dari aplikasi."],
    total: ["Total Rupiah yang diterima hari itu.", "Hanya dibaca."],
    jumlah: ["Jumlah transaksi sukses.", "Hanya dibaca."],
    paket: ["Paket yang dibeli.", "Hanya dibaca."],
    kode_promo: ["Kode promo yang dipakai (kosong = tanpa promo).", "Hanya dibaca."],
  },
  akun_mencurigakan: {
    email: ["Email akun.", "Hanya dibaca. Data pribadi: jangan dibagikan."],
    nama: ["Nama akun.", "Hanya dibaca."],
    dibekukan: ["1 = akun dibekukan.", "Akun beku tetap bisa masuk, tapi tidak bisa memulai tryout atau membuka pembahasan. Ubah lewat tombol di panel, bukan di sel ini."],
    perangkat_terdaftar: ["Perangkat yang boleh memulai tryout dan membuka pembahasan (maksimal 2).", "Hanya dibaca."],
    perangkat_ditolak: ["Perangkat lain yang mencoba memulai tryout atau membuka pembahasan dalam 30 hari terakhir.", "Tanda paling kuat akun dipakai bersama. Hanya dibaca."],
    tolak_mulai: ["Berapa kali perangkat lain ditolak saat memulai tryout (dihitung per perangkat per hari).", "Hanya dibaca."],
    tolak_pembahasan: ["Berapa kali perangkat lain ditolak saat membuka pembahasan (per perangkat per hari).", "Hanya dibaca."],
    tolak_hapus_keluar: ["Berapa kali perangkat tak terdaftar mencoba menghapus perangkat atau mengeluarkan perangkat lain (per perangkat per hari).", "Tanda kuat: orang lain yang tahu kata sandi mencoba menyingkirkan pemilik. Hanya dibaca."],
    hapus_perangkat: ["Berapa kali pemilik menghapus perangkat dalam 30 hari (maksimal 1x per 7 hari).", "Sering menghapus bisa berarti perangkat dipakai bergantian. Hanya dibaca."],
    terakhir: ["Waktu kejadian terakhir.", "Hanya dibaca."],
  },
};

/** For the panel: the whole map, sent once. */
function getColumnHelp() {
  return COLUMN_HELP;
}
