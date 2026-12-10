// Lưu cài đặt, đáp án, lịch sử chấm trên máy (localStorage) và gửi điểm lên Google Sheets.

const K_SETTINGS = 'omr.settings';
const K_KEYS = 'omr.answerKeys';
const K_HISTORY = 'omr.history';
const MAX_HISTORY = 1000;

const load = (k, def) => {
  try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; }
};
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

export const getSettings = () => load(K_SETTINGS, { url: '', key: '', autoCapture: true });
export const setSettings = (s) => save(K_SETTINGS, s);

export const getAnswerKeys = () => load(K_KEYS, null); // { name, loadedAt, keys }
export const setAnswerKeys = (v) => save(K_KEYS, v);

export const getHistory = () => load(K_HISTORY, []);
const setHistory = (h) => save(K_HISTORY, h.slice(0, MAX_HISTORY));

/** Thêm bản ghi mới (đầu danh sách). Trả về bản ghi. */
export function addRecord(record) {
  const h = getHistory();
  const rec = { ...record, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, status: 'pending', error: '' };
  h.unshift(rec);
  setHistory(h);
  return rec;
}

function updateRecord(id, patch) {
  const h = getHistory();
  const i = h.findIndex((r) => r.id === id);
  if (i >= 0) { h[i] = { ...h[i], ...patch }; setHistory(h); }
}

export function clearSent() {
  setHistory(getHistory().filter((r) => r.status !== 'sent'));
}

export const pendingCount = () => getHistory().filter((r) => r.status !== 'sent').length;

/** SBD đã được chấm trước đó (trong lịch sử máy này)? */
export const findBySBD = (sbd) => getHistory().find((r) => r.sbd === sbd);

async function post(body) {
  const { url, key } = getSettings();
  if (!url) throw new Error('Chưa nhập URL Apps Script (vào Cài đặt)');
  // text/plain để tránh CORS preflight (Apps Script không hỗ trợ OPTIONS)
  const res = await fetch(url, { method: 'POST', body: JSON.stringify({ ...body, key }), redirect: 'follow' });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch {
    throw new Error('Apps Script trả về không phải JSON. Kiểm tra lại URL và quyền truy cập "Bất kỳ ai".');
  }
  if (!data.ok) throw new Error(data.error || 'Lỗi không rõ');
  return data;
}

export const ping = () => post({ action: 'ping' });

let flushing = null;
/** Gửi tất cả bản ghi chưa gửi, lần lượt. onChange được gọi sau mỗi bản ghi. */
export function flushQueue(onChange = () => {}) {
  if (flushing) return flushing;
  flushing = (async () => {
    let sent = 0, failed = 0;
    const pending = getHistory().filter((r) => r.status !== 'sent').reverse(); // cũ trước
    for (const r of pending) {
      if (!navigator.onLine) { failed += 1; continue; }
      try {
        const res = await post({ action: 'save', record: r });
        updateRecord(r.id, { status: 'sent', error: '', tab: res.tab });
        sent++;
      } catch (e) {
        updateRecord(r.id, { status: 'error', error: String(e.message || e) });
        failed++;
      }
      onChange();
    }
    return { sent, failed };
  })().finally(() => { flushing = null; });
  return flushing;
}
