const Database = require('better-sqlite3');
const fs       = require('fs');
const path     = require('path');
const config   = require('./config');

const dir = path.dirname(config.DATABASE.PATH);
if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

const db = new Database(config.DATABASE.PATH);
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS orders (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice      TEXT UNIQUE NOT NULL,
    product_name TEXT,
    customer     TEXT,
    chat_id      TEXT,
    amount       INTEGER,
    status       TEXT DEFAULT 'pending',
    account_data TEXT,
    created_at   DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS blacklist (
    chat_id    TEXT PRIMARY KEY,
    reason     TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS pelanggan (
    chat_id    TEXT PRIMARY KEY,
    username   TEXT,
    first_name TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

// ── Orders ───────────────────────────────────────────────────
function simpanOrder(data) {
  db.prepare(`
    INSERT INTO orders (invoice, product_name, customer, chat_id, amount)
    VALUES (@invoice, @product_name, @customer, @chat_id, @amount)
  `).run(data);
}

function updateOrder(invoice, status, account_data) {
  db.prepare(`
    UPDATE orders SET status = ?, account_data = ? WHERE invoice = ?
  `).run(status, account_data || null, invoice);
}

function cariOrder(invoice) {
  return db.prepare(`SELECT * FROM orders WHERE invoice = ?`).get(invoice);
}

function riwayatOrder(chatId, limit = 5) {
  return db.prepare(`
    SELECT * FROM orders WHERE chat_id = ? ORDER BY created_at DESC LIMIT ?
  `).all(String(chatId), limit);
}

// ── Rekap & laporan ──────────────────────────────────────────
function rekapHarian() {
  return db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as lunas,
      SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
      SUM(CASE WHEN status = 'expired' THEN 1 ELSE 0 END) as expired,
      SUM(CASE WHEN status = 'success' THEN amount ELSE 0 END) as omzet
    FROM orders
    WHERE date(created_at) = date('now', 'localtime')
  `).get();
}

function orderPending() {
  return db.prepare(`
    SELECT * FROM orders WHERE status = 'pending' ORDER BY created_at DESC LIMIT 10
  `).all();
}

// ── Blacklist ────────────────────────────────────────────────
function tambahBlacklist(chatId, reason) {
  db.prepare(`
    INSERT OR REPLACE INTO blacklist (chat_id, reason) VALUES (?, ?)
  `).run(String(chatId), reason || 'Tidak ada alasan');
}

function hapusBlacklist(chatId) {
  db.prepare(`DELETE FROM blacklist WHERE chat_id = ?`).run(String(chatId));
}

function cekBlacklist(chatId) {
  return db.prepare(`SELECT * FROM blacklist WHERE chat_id = ?`).get(String(chatId));
}

function daftarBlacklist() {
  return db.prepare(`SELECT * FROM blacklist ORDER BY created_at DESC`).all();
}

// ── Pelanggan (untuk broadcast) ──────────────────────────────
function simpanPelanggan(chatId, username, firstName) {
  db.prepare(`
    INSERT OR REPLACE INTO pelanggan (chat_id, username, first_name)
    VALUES (?, ?, ?)
  `).run(String(chatId), username || '', firstName || '');
}

function semuaPelanggan() {
  return db.prepare(`SELECT * FROM pelanggan`).all();
}

module.exports = {
  simpanOrder, updateOrder, cariOrder, riwayatOrder,
  rekapHarian, orderPending,
  tambahBlacklist, hapusBlacklist, cekBlacklist, daftarBlacklist,
  simpanPelanggan, semuaPelanggan,
};
