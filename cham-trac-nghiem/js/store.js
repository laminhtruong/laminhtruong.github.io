// Lưu cài đặt, đáp án, lịch sử chấm trên máy (localStorage) và gửi điểm lên Google Sheets (nếu chọn).

const K_SETTINGS = 'omr.settings';
const K_KEYS = 'omr.answerKeys';
const K_HISTORY = 'omr.history';
const MAX_HISTORY = 1000; // chỉ áp dụng cho phiếu đã gửi lên Sheets

const load = (k, def) => {
  try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; }
};
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

/** mode: 'local' = chỉ lưu trên máy, 'sheets' = gửi lên Google Sheets. Bản cũ chưa có mode: có URL thì là sheets. */
export const getSettings = () => {
  const s = load(K_SETTINGS, { url: '', key: '', autoCapture: true });
  return { ...s, mode: s.mode ?? (s.url ? 'sheets' : 'local') };
};
export const isLocal = () => getSettings().mode === 'local';
export const setSettings = (s) => save(K_SETTINGS, s);

export const getAnswerKeys = () => load(K_KEYS, null); // { name, loadedAt, keys }
export const setAnswerKeys = (v) => save(K_KEYS, v);

export const getHistory = () => load(K_HISTORY, []);
// Phiếu chưa gửi chỉ có trên máy này nên không bao giờ tự xoá
const setHistory = (h) => save(K_HISTORY, h.filter((r, i) => i < MAX_HISTORY || r.status !== 'sent'));

/** Thêm bản ghi mới (đầu danh sách). Trả về bản ghi. */
export function addRecord(record) {
  const local = isLocal();
  // Lưu trên máy: chấm lại cùng SBD thì thay bản cũ
  const h = getHistory().filter((r) => !local || r.sbd !== record.sbd);
  const rec = { ...record, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, status: local ? 'local' : 'pending', error: '' };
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

export const clearAll = () => setHistory([]);

const isPending = (r) => r.status === 'pending' || r.status === 'error';
/** Số phiếu đang chờ gửi (luôn là 0 khi chỉ lưu trên máy) */
export const pendingCount = () => (isLocal() ? 0 : getHistory().filter(isPending).length);

/** Đưa các phiếu chỉ lưu trên máy vào hàng đợi gửi */
export function queueLocal() {
  setHistory(getHistory().map((r) => (r.status === 'local' ? { ...r, status: 'pending' } : r)));
}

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
  if (isLocal()) return Promise.resolve({ sent: 0, failed: 0 });
  flushing = (async () => {
    let sent = 0, failed = 0;
    const pending = getHistory().filter(isPending).reverse(); // cũ trước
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
