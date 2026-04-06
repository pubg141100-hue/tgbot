// ============================================================
// handler.js v5
// Perubahan dari v4:
// - Reply Keyboard permanen di bawah
// - Sambutan dengan banner + sapaan waktu + nama fallback
// - Satu inline button di sambutan (Lihat Katalog)
// - Validasi stok real-time sebelum generate QRIS
// - Session timeout terintegrasi
// ============================================================

const config  = require('./config');
const api     = require('./api');
const db      = require('./db');
const session = require('./session');
const polling = require('./polling');
const admin   = require('./admin');

function esc(t) {
  return String(t || '').replace(/[_*[\]()~`>#+\-=|{}.!\\]/g, '\\$&');
}

function rp(n) {
  return 'Rp ' + Number(n).toLocaleString('id-ID');
}

// ── Sapaan berdasarkan waktu WIB ─────────────────────────────
function sapaanWaktu() {
  // Offset WIB = UTC+7
  const now      = new Date();
  const wibHour  = (now.getUTCHours() + 7) % 24;

  if (wibHour >= 5  && wibHour < 11) return { salam: 'Selamat pagi',   emoji: '☀️'  };
  if (wibHour >= 11 && wibHour < 15) return { salam: 'Selamat siang',  emoji: '🌤️' };
  if (wibHour >= 15 && wibHour < 19) return { salam: 'Selamat sore',   emoji: '🌆'  };
  return                                     { salam: 'Selamat malam',  emoji: '🌙'  };
}

// ── Validasi nama Telegram (fallback jika aneh) ───────────────
function namaValid(nama) {
  if (!nama) return false;
  if (nama.length > 20) return false;
  // Hanya izinkan huruf, angka, spasi
  return /^[\w\s]+$/.test(nama);
}

// ── Reply Keyboard permanen ───────────────────────────────────
function replyKeyboard() {
  return {
    keyboard: [
      [{ text: '🔍 Cek Pesanan' }, { text: '📋 Riwayat Order' }],
      [{ text: '❓ FAQ / Bantuan' }],
    ],
    resize_keyboard:   true,   // sesuaikan ukuran dengan layar
    one_time_keyboard: false,  // tidak hilang setelah tap
    persistent:        true,   // selalu tampil
  };
}

// ── Kelompokkan produk ────────────────────────────────────────
function grupNama(nama) {
  const alias = {
    'alight motion': 'Alight Motion', 'am': 'Alight Motion',
    'canva': 'Canva', 'capcut': 'CapCut',
    'spotify': 'Spotify', 'youtube': 'YouTube', 'yt': 'YouTube',
    'netflix': 'Netflix', 'prime': 'Prime Video',
    'viu': 'Viu', 'vidio': 'Vidio', 'vd': 'Vidio',
    'chatgpt': 'ChatGPT', 'gpt': 'ChatGPT',
    'discord': 'Discord', 'nitro': 'Discord',
    'disney': 'Disney+', 'hotstar': 'Disney+',
    'wetv': 'WeTV', 'iqiyi': 'iQIYI',
    'zoom': 'Zoom', 'hbo': 'HBO Go',
    'picsart': 'PicsArt', 'vsco': 'VSCO',
    'lightroom': 'Lightroom',
  };
  const lower = nama.toLowerCase();
  for (const [k, v] of Object.entries(alias)) {
    if (new RegExp('\\b' + k + '\\b', 'i').test(lower)) return v;
  }
  const clean = nama.replace(/^\d+\s*(akun|pcs|hari|bulan|tahun)?\s*/i, '').trim();
  const word  = clean.split(' ')[0] || nama;
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function kelompokkan(list) {
  const g = {};
  for (const p of list) {
    const k = grupNama(p.name);
    if (!g[k]) g[k] = [];
    g[k].push(p);
  }
  const sorted = {};
  Object.keys(g).sort().forEach(k => {
    sorted[k] = g[k].sort((a, b) => a.name.localeCompare(b.name));
  });
  return sorted;
}

// ── Pesan sambutan ────────────────────────────────────────────
function pesanSambutan(firstName) {
  const { salam, emoji } = sapaanWaktu();
  const nama   = namaValid(firstName) ? firstName : null;
  const sapaan = nama
    ? salam + ', ' + nama + '\\! ' + emoji
    : salam + '\\! ' + emoji;

  return {
    teks:
      sapaan + '\n\n' +
      'Selamat datang di *' + esc(config.TOKO.NAMA) + '* 🎉\n\n' +
      '✨ Proses otomatis 24 jam\n' +
      '🔒 Aman \\& terpercaya\n' +
      '⚡ Akun langsung dikirim',
    keyboard: {
      inline_keyboard: [
        [{ text: '🛍️ Lihat Katalog', callback_data: 'aksi:katalog' }],
      ],
    },
  };
}

// ── FAQ ───────────────────────────────────────────────────────
function pesanFAQ() {
  let teks = '❓ *FAQ \\- Pertanyaan Umum*\n━━━━━━━━━━━━━━━━━━━━\n\n';
  config.FAQ.forEach((f, i) => {
    teks += '*' + (i + 1) + '\\. ' + esc(f.pertanyaan) + '*\n';
    teks += esc(f.jawaban) + '\n\n';
  });
  return {
    teks,
    keyboard: {
      inline_keyboard: [[{ text: '🛍️ Lihat Katalog', callback_data: 'aksi:katalog' }]],
    },
  };
}

// ── Riwayat ───────────────────────────────────────────────────
function pesanRiwayat(chatId) {
  const list = db.riwayatOrder(chatId, 5);
  if (list.length === 0) {
    return {
      teks: '📋 *Riwayat Order*\n\nBelum ada order nih\\. Yuk mulai belanja\\! 🛍️',
      keyboard: {
        inline_keyboard: [[{ text: '🛍️ Lihat Katalog', callback_data: 'aksi:katalog' }]],
      },
    };
  }
  const statusEmoji = { pending: '⏳', success: '✅', paid: '✅', expired: '❌' };
  let teks = '📋 *Riwayat Order \\(5 Terakhir\\)*\n━━━━━━━━━━━━━━━━━━━━\n\n';
  list.forEach((o, i) => {
    const tgl = new Date(o.created_at).toLocaleDateString('id-ID');
    teks +=
      (i + 1) + '\\. *' + esc(o.product_name) + '*\n' +
      '   ' + (statusEmoji[o.status] || '•') + ' ' + esc(o.status) +
      ' \\| ' + esc(rp(o.amount)) + '\n' +
      '   🗓️ ' + esc(tgl) + '\n' +
      '   🔖 `' + esc(o.invoice) + '`\n\n';
  });
  return {
    teks,
    keyboard: {
      inline_keyboard: [[{ text: '🛍️ Lihat Katalog', callback_data: 'aksi:katalog' }]],
    },
  };
}

// ── Status pesanan ────────────────────────────────────────────
function pesanStatus(order) {
  const statusMap = {
    pending: '⏳ Menunggu Pembayaran',
    success: '✅ Selesai',
    paid:    '✅ Lunas',
    expired: '❌ Kadaluarsa',
  };
  let teks =
    '🔍 *STATUS PESANAN*\n' +
    '━━━━━━━━━━━━━━━━━━━━\n' +
    '🔖 Invoice : `' + esc(order.invoice) + '`\n' +
    '📦 Produk  : ' + esc(order.product_name) + '\n' +
    '💰 Total   : ' + esc(rp(order.amount)) + '\n' +
    '📌 Status  : ' + esc(statusMap[order.status] || order.status) + '\n' +
    '━━━━━━━━━━━━━━━━━━━━';
  if ((order.status === 'success' || order.status === 'paid') && order.account_data) {
    teks += '\n\n🎉 *Data Akun:*\n```\n' + order.account_data + '\n```';
  }
  return teks;
}

// ── Tombol katalog ────────────────────────────────────────────
function tombolKatalog(grupList) {
  const rows = [];
  for (let i = 0; i < grupList.length; i += 2) {
    const row = [{ text: grupList[i], callback_data: 'grup:' + grupList[i] }];
    if (grupList[i + 1]) row.push({ text: grupList[i + 1], callback_data: 'grup:' + grupList[i + 1] });
    rows.push(row);
  }
  return {
    teks: '🛍️ *Katalog ' + esc(config.TOKO.NAMA) + '*\n\nPilih aplikasinya 👇',
    keyboard: { inline_keyboard: rows },
  };
}

// ── Tombol varian simpel ──────────────────────────────────────
function tombolVarianSimpel(grupNamaStr, items) {
  const tersedia = items.filter(p => p.stock > 0);
  const habis    = items.filter(p => p.stock === 0);

  let teks = '📦 *' + esc(grupNamaStr) + '*\n━━━━━━━━━━━━━━━━━━━━\n\nPilih paket 👇\n';
  if (habis.length > 0) {
    teks += '\n_Tidak tersedia: ' + habis.map(p => esc(p.name)).join(', ') + '_\n';
  }

  const rows = tersedia.map(p => [{
    text:          p.name + '  —  ' + rp(p.harga_jual),
    callback_data: 'pilih:' + p.id,
  }]);
  rows.push([{ text: '🔙 Kembali ke Katalog', callback_data: 'aksi:katalog' }]);

  return { teks, keyboard: { inline_keyboard: rows } };
}

// ── Detail + konfirmasi ───────────────────────────────────────
function pesanDetailKonfirmasi(produk) {
  let teks =
    '🛒 *DETAIL PAKET*\n' +
    '━━━━━━━━━━━━━━━━━━━━\n' +
    '📦 *' + esc(produk.name) + '*\n' +
    '💰 Harga : *' + esc(rp(produk.harga_jual)) + '*\n' +
    '📦 Stok  : ' + esc(String(produk.stock)) + ' tersedia\n';
  if (produk.description) {
    teks += '📝 Info  : _' + esc(produk.description) + '_\n';
  }
  teks += '━━━━━━━━━━━━━━━━━━━━\n\nLanjut bayar sekarang\\?';

  return {
    teks,
    keyboard: {
      inline_keyboard: [
        [
          { text: '✅ Lanjut Bayar',    callback_data: 'konfirmasi:lanjut' },
          { text: '❌ Batal',           callback_data: 'konfirmasi:batal'  },
        ],
        [{ text: '🔙 Pilih Paket Lain', callback_data: 'kembali:varian'   }],
      ],
    },
  };
}

// ============================================================
// HANDLER PESAN TEKS
// ============================================================
async function onTeks(chatId, teks, firstName, fn) {
  const s           = session.get(chatId);
  const input       = teks.trim().toLowerCase();
  const isAdminUser = admin.isAdmin(chatId);

  // Update timestamp aktivitas
  session.touch(chatId);

  // ── Global commands ────────────────────────────────────
  if (['/start', 'menu', 'halo', 'hai', 'hi', 'start'].includes(input)) {
    session.reset(chatId);
    const m = pesanSambutan(firstName);

    // Kirim banner dulu, lalu pesan sambutan
    await fn.kirimBanner(chatId, m.teks, m.keyboard);

    // Set reply keyboard permanen
    await fn.setReplyKeyboard(chatId);
    return;
  }

  if (input === '/batal' || input === 'batal') {
    session.reset(chatId);
    return fn.kirim(chatId, 'Order dibatalin 👍\n\nKetik /start atau tap *Lihat Katalog* untuk mulai lagi\\.', null);
  }

  if (input === '/admin' && isAdminUser) {
    const m = admin.menuAdmin();
    return fn.kirim(chatId, m.teks, m.keyboard);
  }

  // ── Reply Keyboard shortcuts ───────────────────────────
  if (teks === '🔍 Cek Pesanan') {
    s.state = 'cek_invoice';
    session.touch(chatId);
    return fn.kirim(chatId,
      '🔍 *Cek Status Pesanan*\n\nKetik nomor invoice kamu\n_\\(contoh: INV\\-12345\\)_',
      { inline_keyboard: [] }
    );
  }

  if (teks === '📋 Riwayat Order') {
    const r = pesanRiwayat(chatId);
    return fn.kirim(chatId, r.teks, r.keyboard);
  }

  if (teks === '❓ FAQ / Bantuan') {
    const f = pesanFAQ();
    return fn.kirim(chatId, f.teks, f.keyboard);
  }

  // ── Perintah admin ─────────────────────────────────────
  if (isAdminUser) {
    const handled = await admin.handleAdminTeks(chatId, teks, s, fn);
    if (handled !== false) return;
  }

  // ── Sedang nunggu bayar ────────────────────────────────
  if (s.state === 'waiting_payment') {
    return fn.kirim(chatId,
      '⏳ Masih nunggu pembayaran kamu\\!\n\n' +
      'Invoice: `' + esc(s.invoice) + '`\n\n' +
      'Scan QRIS\\-nya ya, akun langsung otomatis dikirim 😊\n\n' +
      'Mau batalin\\? Ketik /batal'
    );
  }

  // ── Nunggu invoice ─────────────────────────────────────
  if (s.state === 'cek_invoice') {
    const inv   = teks.trim().toUpperCase();
    const order = db.cariOrder(inv);
    session.reset(chatId);

    if (order) {
      return fn.kirim(chatId, pesanStatus(order), {
        inline_keyboard: [[{ text: '🛍️ Lihat Katalog', callback_data: 'aksi:katalog' }]],
      });
    }

    const res = await api.cekStatus(inv);
    if (res && res.success) {
      const st = res.status || (res.data && res.data.status) || 'unknown';
      return fn.kirim(chatId,
        '🔍 Status invoice `' + esc(inv) + '`: *' + esc(st) + '*', {
          inline_keyboard: [[{ text: '🛍️ Lihat Katalog', callback_data: 'aksi:katalog' }]],
        }
      );
    }

    return fn.kirim(chatId,
      '❌ Invoice `' + esc(inv) + '` tidak ditemukan\\.\n\nPastikan nomornya benar ya 😊', {
        inline_keyboard: [[{ text: '🛍️ Lihat Katalog', callback_data: 'aksi:katalog' }]],
      }
    );
  }

  // ── Admin state input ──────────────────────────────────
  if (s.state && s.state.startsWith('admin_')) {
    if (isAdminUser) {
      const handled = await admin.handleAdminTeks(chatId, teks, s, fn);
      if (handled !== false) return;
    }
  }

  // Fallback
  return fn.kirim(chatId,
    'Ketik /start untuk mulai, atau tap tombol di bawah 👇'
  );
}

// ============================================================
// HANDLER CALLBACK (tap tombol inline)
// ============================================================
async function onCallback(chatId, data, msgId, fn) {
  const s           = session.get(chatId);
  const isAdminUser = admin.isAdmin(chatId);

  // Update timestamp
  session.touch(chatId);

  if (s.state === 'waiting_payment') return;

  const colonIdx = data.indexOf(':');
  const aksi     = data.slice(0, colonIdx);
  const nilai    = data.slice(colonIdx + 1);

  // ── Admin ──────────────────────────────────────────────
  if (aksi === 'admin' && isAdminUser) {
    const handled = await admin.handleAdminCallback(chatId, nilai, msgId, s, fn);
    if (handled !== false) return;
  }

  // ── Aksi ───────────────────────────────────────────────
  if (aksi === 'aksi') {
    if (nilai === 'katalog') {
      await fn.edit(chatId, msgId, '⏳ Ngambil katalog terbaru\\.\\.\\.');
      const list = await api.getProduk();
      if (!list) {
        return fn.edit(chatId, msgId, '⚠️ Gagal ambil katalog\\. Coba lagi ya\\!', {
          inline_keyboard: [[{ text: '🔄 Coba Lagi', callback_data: 'aksi:katalog' }]],
        });
      }
      const grouped = kelompokkan(list);
      s.grouped     = grouped;
      s.grupList    = Object.keys(grouped);
      s.state       = 'browsing';
      const m = tombolKatalog(s.grupList);
      return fn.edit(chatId, msgId, m.teks, m.keyboard);
    }
  }

  // ── Pilih grup ─────────────────────────────────────────
  if (aksi === 'grup') {
    const items    = s.grouped && s.grouped[nilai];
    if (!items) return;
    const tersedia = items.filter(p => p.stock > 0);

    if (tersedia.length === 0) {
      return fn.edit(chatId, msgId,
        '😔 Semua paket *' + esc(nilai) + '* lagi habis\\.\nCoba pilih aplikasi lain ya\\!', {
          inline_keyboard: [[{ text: '🔙 Kembali ke Katalog', callback_data: 'aksi:katalog' }]],
        }
      );
    }

    s.varianList  = items;
    s.grupDipilih = nilai;
    s.state       = 'pilih_varian';
    const m = tombolVarianSimpel(nilai, items);
    return fn.edit(chatId, msgId, m.teks, m.keyboard);
  }

  // ── Pilih varian → tampil detail ───────────────────────
  if (aksi === 'pilih') {
    const pid    = parseInt(nilai);
    const produk = s.varianList && s.varianList.find(p => p.id === pid);

    if (!produk || produk.stock === 0) {
      return fn.edit(chatId, msgId,
        '😔 Paket ini habis\\. Pilih yang lain ya\\!', {
          inline_keyboard: [[{ text: '🔙 Pilih Paket Lain', callback_data: 'kembali:varian' }]],
        }
      );
    }

    s.produk = produk;
    s.state  = 'konfirmasi';
    const d = pesanDetailKonfirmasi(produk);
    return fn.edit(chatId, msgId, d.teks, d.keyboard);
  }

  // ── Kembali ────────────────────────────────────────────
  if (aksi === 'kembali') {
    if (nilai === 'varian' && s.grupDipilih && s.varianList) {
      s.state  = 'pilih_varian';
      s.produk = null;
      const m = tombolVarianSimpel(s.grupDipilih, s.varianList);
      return fn.edit(chatId, msgId, m.teks, m.keyboard);
    }
  }

  // ── Konfirmasi ─────────────────────────────────────────
  if (aksi === 'konfirmasi') {
    if (nilai === 'batal') {
      s.state  = 'pilih_varian';
      s.produk = null;
      const m = tombolVarianSimpel(s.grupDipilih, s.varianList);
      return fn.edit(chatId, msgId, '❌ Dibatalin\\.\n\n' + m.teks, m.keyboard);
    }

    if (nilai === 'lanjut') {
      // ── VALIDASI STOK REAL-TIME ──────────────────────
      await fn.edit(chatId, msgId, '⏳ Validasi stok & generate QRIS\\.\\.\\.');

      const produkTerbaru = await api.getProduk();
      if (produkTerbaru) {
        const cekProduk = produkTerbaru.find(p => p.id === s.produk.id);
        if (!cekProduk || cekProduk.stock === 0) {
          session.reset(chatId);
          return fn.kirim(chatId,
            '😔 *Maaf, stok habis\\!*\n\n' +
            'Produk *' + esc(s.produk.name) + '* baru saja habis\\.\n\n' +
            'Pilih produk lain ya\\!', {
              inline_keyboard: [[{ text: '🛍️ Lihat Katalog', callback_data: 'aksi:katalog' }]],
            }
          );
        }
        // Update harga terbaru (mungkin sudah berubah)
        s.produk.harga_jual = cekProduk.harga_jual;
        s.produk.stock      = cekProduk.stock;
      }

      // ── BUAT TAGIHAN ──────────────────────────────────
      const tagihan = await api.buatTagihan(s.produk.harga_jual);
      if (!tagihan || !tagihan.success) {
        session.reset(chatId);
        return fn.kirim(chatId, '⚠️ Gagal buat tagihan\\. Coba lagi ya 🙏', {
          inline_keyboard: [[{ text: '🛍️ Lihat Katalog', callback_data: 'aksi:katalog' }]],
        });
      }

      const invoice    = (tagihan.data && tagihan.data.invoice)     || tagihan.invoice;
      const qrImage    = (tagihan.data && tagihan.data.qr_image)    || tagihan.qr_image;
      const totalBayar = (tagihan.data && tagihan.data.total_bayar) || tagihan.total_bayar || s.produk.harga_jual;

      if (!invoice) {
        session.reset(chatId);
        return fn.kirim(chatId, '⚠️ Gagal buat tagihan\\. Coba lagi ya 🙏', {
          inline_keyboard: [[{ text: '🛍️ Lihat Katalog', callback_data: 'aksi:katalog' }]],
        });
      }

      s.invoice = invoice;
      s.state   = 'waiting_payment';

      db.simpanOrder({
        invoice,
        product_name: s.produk.name,
        customer:     'Telegram User',
        chat_id:      String(chatId),
        amount:       totalBayar,
      });

      const menit   = config.POLLING.TIMEOUT_MS / 60000;
      const caption =
        '🧾 *INVOICE ORDER*\n' +
        '━━━━━━━━━━━━━━━━━━━━\n' +
        '📦 Produk  : ' + esc(s.produk.name) + '\n' +
        '🔖 Invoice : `' + esc(invoice) + '`\n' +
        '💰 Total   : *' + esc(rp(totalBayar)) + '*\n' +
        '━━━━━━━━━━━━━━━━━━━━\n\n' +
        'Scan QRIS di atas untuk bayar ⬆️\n\n' +
        '⏱️ Batas waktu: *' + menit + ' menit*\n' +
        'Akun langsung otomatis dikirim setelah bayar\\!\n\n' +
        '_Mau batal\\? Ketik /batal_';

      if (qrImage) {
        await fn.kirimFoto(chatId, qrImage, caption);
      } else {
        await fn.kirim(chatId, caption);
      }

      await fn.kirimAdmin(
        '🔔 *ORDER BARU MASUK\\!*\n' +
        '━━━━━━━━━━━━━━━━━━━━\n' +
        '📦 Produk  : ' + esc(s.produk.name) + '\n' +
        '🔖 Invoice : `' + esc(invoice) + '`\n' +
        '💰 Total   : ' + esc(rp(totalBayar)) + '\n' +
        '🆔 ChatID  : `' + esc(chatId) + '`\n' +
        '━━━━━━━━━━━━━━━━━━━━\n' +
        '⏳ Menunggu pembayaran\\.\\.\\.'
      );

      polling.mulai(chatId, invoice, {
        produk: s.produk.name,
        total:  totalBayar,
        toko:   config.TOKO.NAMA,
      }, fn.kirim, fn.kirimAdmin);
    }
  }
}

module.exports = { onTeks, onCallback };
