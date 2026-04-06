const TelegramBot = require('node-telegram-bot-api');
const config      = require('./config');
const handler     = require('./handler');
const db          = require('./db');
const admin       = require('./admin');
const antispam    = require('./antispam');
const session     = require('./session');
const setup       = require('./setup');

const bot      = new TelegramBot(config.TELEGRAM.TOKEN, { polling: true });
const ADMIN_ID = String(config.TOKO.ADMIN_CHAT_ID);

console.log('\n=== BOT TELEGRAM PREMKU V5 STARTING ===');
console.log('Toko  :', config.TOKO.NAMA);
console.log('Markup:', config.TOKO.MARKUP + (config.TOKO.MARKUP_TYPE === 'percent' ? '%' : ' (fixed)'));
console.log('Admin :', ADMIN_ID);
console.log('=======================================\n');

function esc(t) {
  return String(t || '').replace(/[_*[\]()~`>#+\-=|{}.!\\]/g, '\\$&');
}

// ── Kirim teks ───────────────────────────────────────────────
async function kirim(chatId, teks, keyboard) {
  try {
    const opt = { parse_mode: 'MarkdownV2' };
    if (keyboard) opt.reply_markup = keyboard;
    await bot.sendMessage(chatId, teks, opt);
  } catch (err) {
    console.error('[KIRIM ERROR]', chatId, err.message);
  }
}

// ── Kirim raw (broadcast) ────────────────────────────────────
async function kirimRaw(chatId, teks) {
  try {
    await bot.sendMessage(chatId, teks, { parse_mode: 'MarkdownV2' });
  } catch (err) {
    throw err;
  }
}

// ── Edit pesan ───────────────────────────────────────────────
async function edit(chatId, msgId, teks, keyboard) {
  try {
    const opt = { chat_id: chatId, message_id: msgId, parse_mode: 'MarkdownV2' };
    if (keyboard) opt.reply_markup = keyboard;
    await bot.editMessageText(teks, opt);
  } catch (err) {
    await kirim(chatId, teks, keyboard);
  }
}

// ── Kirim foto QRIS (base64) ─────────────────────────────────
async function kirimFoto(chatId, base64Str, caption) {
  try {
    const data   = base64Str.replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(data, 'base64');
    await bot.sendPhoto(chatId, buffer, { caption, parse_mode: 'MarkdownV2' });
  } catch (err) {
    console.error('[FOTO ERROR]', chatId, err.message);
    await kirim(chatId, caption);
  }
}

// ── Kirim banner sambutan (foto + caption + inline button) ───
async function kirimBanner(chatId, teks, keyboard) {
  try {
    const opt = { caption: teks, parse_mode: 'MarkdownV2' };
    if (keyboard) opt.reply_markup = keyboard;
    await bot.sendPhoto(chatId, config.TELEGRAM.BANNER_ID, opt);
  } catch (err) {
    console.error('[BANNER ERROR]', chatId, err.message);
    // Fallback: kirim teks saja jika banner gagal
    await kirim(chatId, teks, keyboard);
  }
}

// ── Set Reply Keyboard permanen ──────────────────────────────
async function setReplyKeyboard(chatId) {
  try {
    await bot.sendMessage(chatId, '👇', {
      reply_markup: {
        keyboard: [
          [{ text: '🔍 Cek Pesanan' }, { text: '📋 Riwayat Order' }],
          [{ text: '❓ FAQ / Bantuan' }],
        ],
        resize_keyboard:   true,
        one_time_keyboard: false,
        persistent:        true,
      },
    });
    // Hapus pesan "👇" setelah keyboard terpasang
    // (tidak semua versi API support deleteMessage, jadi dibungkus try-catch)
  } catch (err) {
    console.error('[REPLY KB ERROR]', chatId, err.message);
  }
}

// ── Kirim ke admin ───────────────────────────────────────────
async function kirimAdmin(teks) {
  if (!ADMIN_ID || ADMIN_ID === 'ISI_CHAT_ID_ADMIN') return;
  await kirim(ADMIN_ID, teks);
}

const fn = { kirim, kirimRaw, edit, kirimFoto, kirimBanner, setReplyKeyboard, kirimAdmin };

// ── Fungsi startup normal (setelah setup selesai) ────────────
function startNormal() {
  console.log('[BOT] Mode normal aktif, siap menerima pesan\n');

  // Session auto-timeout
  session.mulaiAutoTimeout((chatId) => {
    // Tidak kirim notif ke pelanggan saat timeout — biarkan saja
    // Pelanggan akan dapat menu fresh saat mereka kirim pesan lagi
    console.log('[SESSION] Reset:', chatId);
  });

  // Laporan harian
  admin.mulaiLaporanHarian(kirimAdmin);

  // ── Event: pesan teks ──────────────────────────────────
  bot.on('message', async (msg) => {
    if (!msg.text) return;
    const chatId    = msg.chat.id;
    const firstName = msg.from && msg.from.first_name || '';

    // Cek blacklist
    if (db.cekBlacklist(chatId)) {
      return bot.sendMessage(chatId,
        '🚫 Akun kamu diblokir\\. Hubungi admin jika ada pertanyaan\\.', {
          parse_mode: 'MarkdownV2',
        }
      );
    }

    // Anti spam (skip admin)
    if (!admin.isAdmin(chatId)) {
      const spam = antispam.cek(chatId);
      if (spam.spam) {
        console.log('[SPAM]', chatId, spam.tipe);
        return kirim(chatId, '🚫 ' + spam.alasan);
      }
      if (spam.warning) {
        await kirim(chatId, spam.pesan);
      }
    }

    // Simpan pelanggan untuk broadcast
    db.simpanPelanggan(chatId, msg.from.username, firstName);

    console.log('[MSG]', chatId, '(' + (msg.from.username || firstName || 'user') + '):', msg.text);
    bot.sendChatAction(chatId, 'typing').catch(() => {});

    try {
      await handler.onTeks(chatId, msg.text, firstName, fn);
    } catch (err) {
      console.error('[MSG ERROR]', chatId, err.message);
      await kirim(chatId, '⚠️ Ada error\\. Ketik /start untuk mulai lagi\\.');
    }
  });

  // ── Event: tap tombol inline ──────────────────────────
  bot.on('callback_query', async (q) => {
    const chatId = q.message.chat.id;
    const msgId  = q.message.message_id;

    if (db.cekBlacklist(chatId)) {
      return bot.answerCallbackQuery(q.id, { text: '🚫 Akun kamu diblokir.' });
    }

    if (!admin.isAdmin(chatId)) {
      const spam = antispam.cek(chatId);
      if (spam.spam) {
        return bot.answerCallbackQuery(q.id, {
          text: 'Terlalu cepat! Tunggu sebentar ya 😅', show_alert: false,
        });
      }
    }

    bot.answerCallbackQuery(q.id).catch(() => {});
    console.log('[BTN]', chatId, ':', q.data);

    try {
      await handler.onCallback(chatId, q.data, msgId, fn);
    } catch (err) {
      console.error('[BTN ERROR]', chatId, err.message);
    }
  });

  // ── Error polling ─────────────────────────────────────
  bot.on('polling_error', (err) => {
    console.error('[POLLING ERROR]', err.message);
    if (err.message.includes('401')) {
      console.error('[FATAL] Token tidak valid!');
      process.exit(1);
    }
  });
}

// ── Startup ───────────────────────────────────────────────────
bot.getMe().then(async (me) => {
  console.log('✅ Bot terhubung sebagai @' + me.username + '\n');

  // Cek apakah banner sudah di-setup
  if (!setup.sudahSetup(config)) {
    // Mode setup: minta admin kirim banner dulu
    await setup.mulaiSetup(bot, ADMIN_ID, (fileId) => {
      // Update config di memori
      config.TELEGRAM.BANNER_ID = fileId;
      // Mulai normal setelah setup selesai
      startNormal();
      kirimAdmin('✅ *Bot ' + esc(config.TOKO.NAMA) + ' V5 Online\\!*\n\nBot siap menerima pelanggan 🚀');
    });
  } else {
    // Banner sudah ada, langsung jalan normal
    startNormal();
    kirimAdmin(
      '✅ *Bot ' + esc(config.TOKO.NAMA) + ' V5 Online\\!*\n\n' +
      'Fitur baru:\n' +
      '\\- Banner sambutan dengan sapaan waktu\n' +
      '\\- Reply keyboard permanen\n' +
      '\\- Validasi stok real\\-time\n' +
      '\\- Session timeout 10 menit'
    );
  }
}).catch(err => {
  console.error('[STARTUP ERROR]', err.message);
  process.exit(1);
});

process.on('SIGINT', () => {
  console.log('\nBot dihentikan. Sampai jumpa!');
  bot.stopPolling();
  process.exit(0);
});
