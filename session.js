// ============================================================
// session.js v5 — State Management + Timeout Otomatis
// Session non-payment direset setelah 10 menit tidak aktif
// ============================================================

const config   = require('./config');
const sessions = new Map();

function get(chatId) {
  if (!sessions.has(chatId)) {
    sessions.set(chatId, {
      state:        'menu',
      grouped:      null,
      grupList:     [],
      varianList:   [],
      grupDipilih:  null,
      produk:       null,
      invoice:      null,
      timer:        null,
      lastActivity: Date.now(),  // ← timestamp aktivitas terakhir
    });
  }
  return sessions.get(chatId);
}

// Update timestamp setiap ada aktivitas
function touch(chatId) {
  const s = sessions.get(chatId);
  if (s) s.lastActivity = Date.now();
}

function reset(chatId) {
  const s = sessions.get(chatId);
  if (s && s.timer) clearInterval(s.timer);
  sessions.delete(chatId);
}

// ── Background: cek & reset session yang expired ─────────────
function mulaiAutoTimeout(onTimeout) {
  setInterval(() => {
    const sekarang = Date.now();
    const timeout  = config.SESSION.TIMEOUT_MS;

    for (const [chatId, s] of sessions.entries()) {
      // Jangan reset session yang sedang nunggu pembayaran
      if (s.state === 'waiting_payment') continue;

      // Cek apakah sudah melewati batas waktu
      if (sekarang - s.lastActivity > timeout) {
        console.log('[SESSION] Timeout:', chatId, '| state:', s.state);
        reset(chatId);

        // Callback untuk kirim notif ke pelanggan jika perlu
        if (onTimeout) onTimeout(chatId);
      }
    }
  }, config.SESSION.CHECK_MS);

  console.log('[SESSION] Auto-timeout aktif: ' + (config.SESSION.TIMEOUT_MS / 60000) + ' menit');
}

module.exports = { get, touch, reset, mulaiAutoTimeout };
