// ============================================================
// admin.js — Panel Admin, Broadcast, Laporan Harian
// Semua perintah khusus admin ada di sini
// ============================================================

const cron   = require('node-cron');
const db     = require('./db');
const config = require('./config');

const ADMIN_ID = String(config.TOKO.ADMIN_CHAT_ID);

function esc(t) {
  return String(t || '').replace(/[_*[\]()~`>#+\-=|{}.!\\]/g, '\\$&');
}

function rp(n) {
  return 'Rp ' + Number(n || 0).toLocaleString('id-ID');
}

function isAdmin(chatId) {
  return String(chatId) === ADMIN_ID;
}

// ==========================================
// MENU ADMIN
// ==========================================
function menuAdmin() {
  return {
    teks:
      '🔧 *PANEL ADMIN*\n' +
      '━━━━━━━━━━━━━━━━━━━━\n' +
      'Selamat datang, Admin\\!\n\n' +
      'Pilih menu 👇',
    keyboard: {
      inline_keyboard: [
        [{ text: '📊 Rekap Hari Ini',   callback_data: 'admin:rekap'     }],
        [{ text: '⏳ Order Pending',     callback_data: 'admin:pending'   }],
        [{ text: '📢 Broadcast Pesan',   callback_data: 'admin:broadcast' }],
        [{ text: '🚫 Kelola Blacklist',  callback_data: 'admin:blacklist' }],
        [{ text: '🔙 Menu Utama',        callback_data: 'aksi:menu'       }],
      ],
    },
  };
}

// ==========================================
// REKAP HARIAN
// ==========================================
function pesanRekap() {
  const r = db.rekapHarian();
  return (
    '📊 *REKAP HARI INI*\n' +
    '━━━━━━━━━━━━━━━━━━━━\n' +
    '📥 Total Order  : ' + esc(r.total) + '\n' +
    '✅ Lunas        : ' + esc(r.lunas) + '\n' +
    '⏳ Pending      : ' + esc(r.pending) + '\n' +
    '❌ Expired      : ' + esc(r.expired) + '\n' +
    '━━━━━━━━━━━━━━━━━━━━\n' +
    '💰 Total Omzet  : *' + esc(rp(r.omzet)) + '*'
  );
}

// ==========================================
// ORDER PENDING
// ==========================================
function pesanPending() {
  const list = db.orderPending();
  if (list.length === 0) {
    return '✅ Tidak ada order pending saat ini\\.';
  }
  let teks = '⏳ *ORDER PENDING*\n━━━━━━━━━━━━━━━━━━━━\n\n';
  list.forEach((o, i) => {
    const tgl = new Date(o.created_at).toLocaleString('id-ID');
    teks +=
      (i + 1) + '\\. `' + esc(o.invoice) + '`\n' +
      '   📦 ' + esc(o.product_name) + '\n' +
      '   💰 ' + esc(rp(o.amount)) + '\n' +
      '   🕐 ' + esc(tgl) + '\n\n';
  });
  return teks;
}

// ==========================================
// BLACKLIST
// ==========================================
function pesanBlacklist() {
  const list = db.daftarBlacklist();
  if (list.length === 0) {
    return {
      teks: '✅ Blacklist kosong\\.',
      keyboard: {
        inline_keyboard: [
          [{ text: '🔙 Panel Admin', callback_data: 'admin:panel' }],
        ],
      },
    };
  }
  let teks = '🚫 *DAFTAR BLACKLIST*\n━━━━━━━━━━━━━━━━━━━━\n\n';
  list.forEach((b, i) => {
    teks += (i + 1) + '\\. `' + esc(b.chat_id) + '`\n   Alasan: ' + esc(b.reason) + '\n\n';
  });
  return {
    teks,
    keyboard: {
      inline_keyboard: [
        [{ text: '➕ Tambah Blacklist', callback_data: 'admin:bl_tambah' }],
        [{ text: '➖ Hapus Blacklist',  callback_data: 'admin:bl_hapus'  }],
        [{ text: '🔙 Panel Admin',      callback_data: 'admin:panel'     }],
      ],
    },
  };
}

// ==========================================
// HANDLER PERINTAH ADMIN (teks)
// ==========================================
async function handleAdminTeks(chatId, teks, s, fn) {
  const input = teks.trim();

  // Tambah blacklist: /blokir [chatId] [alasan]
  if (input.startsWith('/blokir ')) {
    const parts  = input.split(' ');
    const target = parts[1];
    const alasan = parts.slice(2).join(' ') || 'Tidak ada alasan';
    if (!target) return fn.kirim(chatId, 'Format: /blokir \\[chatId\\] \\[alasan\\]');
    db.tambahBlacklist(target, alasan);
    return fn.kirim(chatId, '✅ ChatId `' + esc(target) + '` berhasil diblokir\\.');
  }

  // Hapus blacklist: /unblokir [chatId]
  if (input.startsWith('/unblokir ')) {
    const target = input.split(' ')[1];
    if (!target) return fn.kirim(chatId, 'Format: /unblokir \\[chatId\\]');
    db.hapusBlacklist(target);
    return fn.kirim(chatId, '✅ ChatId `' + esc(target) + '` berhasil dihapus dari blacklist\\.');
  }

  // Broadcast: /broadcast [pesan]
  if (input.startsWith('/broadcast ')) {
    const pesan     = input.slice('/broadcast '.length).trim();
    const pelanggan = db.semuaPelanggan();
    if (pelanggan.length === 0) {
      return fn.kirim(chatId, '😔 Belum ada pelanggan terdaftar\\.');
    }

    await fn.kirim(chatId,
      '📢 Mengirim broadcast ke *' + esc(pelanggan.length) + '* pelanggan\\.\\.\\.'
    );

    let berhasil = 0;
    let gagal    = 0;
    for (const p of pelanggan) {
      try {
        await fn.kirimRaw(p.chat_id,
          '📢 *PENGUMUMAN dari ' + esc(config.TOKO.NAMA) + '*\n\n' + esc(pesan)
        );
        berhasil++;
        // Delay kecil agar tidak kena rate limit Telegram
        await new Promise(r => setTimeout(r, 100));
      } catch (err) {
        gagal++;
      }
    }

    return fn.kirim(chatId,
      '✅ Broadcast selesai\\!\n\n' +
      '✅ Berhasil : ' + esc(berhasil) + '\n' +
      '❌ Gagal    : ' + esc(gagal)
    );
  }

  // State nunggu input blacklist tambah
  if (s.state === 'admin_bl_tambah') {
    const parts  = input.split(' ');
    const target = parts[0];
    const alasan = parts.slice(1).join(' ') || 'Tidak ada alasan';
    db.tambahBlacklist(target, alasan);
    s.state = 'menu';
    return fn.kirim(chatId, '✅ ChatId `' + esc(target) + '` berhasil diblokir\\.');
  }

  // State nunggu input blacklist hapus
  if (s.state === 'admin_bl_hapus') {
    db.hapusBlacklist(input);
    s.state = 'menu';
    return fn.kirim(chatId, '✅ ChatId `' + esc(input) + '` berhasil dihapus dari blacklist\\.');
  }

  return false; // bukan perintah admin
}

// ==========================================
// HANDLER CALLBACK ADMIN (tap tombol)
// ==========================================
async function handleAdminCallback(chatId, nilai, msgId, s, fn) {
  if (nilai === 'panel') {
    const m = menuAdmin();
    return fn.edit(chatId, msgId, m.teks, m.keyboard);
  }

  if (nilai === 'rekap') {
    return fn.edit(chatId, msgId, pesanRekap(), {
      inline_keyboard: [[{ text: '🔙 Panel Admin', callback_data: 'admin:panel' }]],
    });
  }

  if (nilai === 'pending') {
    return fn.edit(chatId, msgId, pesanPending(), {
      inline_keyboard: [[{ text: '🔙 Panel Admin', callback_data: 'admin:panel' }]],
    });
  }

  if (nilai === 'blacklist') {
    const bl = pesanBlacklist();
    return fn.edit(chatId, msgId, bl.teks, bl.keyboard);
  }

  if (nilai === 'bl_tambah') {
    s.state = 'admin_bl_tambah';
    return fn.edit(chatId, msgId,
      '➕ *Tambah Blacklist*\n\nKetik ChatID dan alasan\\:\n`chatId alasan`\n\n_Contoh: 123456789 penipuan_', {
        inline_keyboard: [[{ text: '❌ Batal', callback_data: 'admin:blacklist' }]],
      }
    );
  }

  if (nilai === 'bl_hapus') {
    s.state = 'admin_bl_hapus';
    return fn.edit(chatId, msgId,
      '➖ *Hapus Blacklist*\n\nKetik ChatID yang mau dihapus:', {
        inline_keyboard: [[{ text: '❌ Batal', callback_data: 'admin:blacklist' }]],
      }
    );
  }

  if (nilai === 'broadcast') {
    return fn.edit(chatId, msgId,
      '📢 *Broadcast Pesan*\n\n' +
      'Ketik perintah berikut di chat:\n\n' +
      '`/broadcast pesan yang ingin dikirim`\n\n' +
      '_Pesan akan dikirim ke semua pelanggan yang pernah pakai bot ini\\_', {
        inline_keyboard: [[{ text: '🔙 Panel Admin', callback_data: 'admin:panel' }]],
      }
    );
  }

  return false;
}

// ==========================================
// LAPORAN HARIAN OTOMATIS (setiap jam 00.00)
// ==========================================
function mulaiLaporanHarian(kirimAdmin) {
  cron.schedule('0 0 * * *', async () => {
    console.log('[CRON] Kirim laporan harian...');
    const teks =
      '📊 *LAPORAN HARIAN*\n' +
      esc(new Date().toLocaleDateString('id-ID', { dateStyle: 'full' })) + '\n' +
      '━━━━━━━━━━━━━━━━━━━━\n' +
      pesanRekap().split('\n').slice(1).join('\n'); // skip header duplikat
    await kirimAdmin(teks);
  }, { timezone: 'Asia/Jakarta' });

  console.log('[CRON] Laporan harian dijadwalkan setiap 00:00 WIB');
}

module.exports = {
  isAdmin,
  menuAdmin,
  pesanRekap,
  pesanPending,
  pesanBlacklist,
  handleAdminTeks,
  handleAdminCallback,
  mulaiLaporanHarian,
};
