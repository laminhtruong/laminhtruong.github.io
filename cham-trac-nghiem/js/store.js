// Lưu cài đặt, đáp án, lịch sử chấm trên máy (localStorage) và gửi điểm lên Google Sheets (nếu chọn).

const K_SETTINGS = 'omr.settings';
const K_KEYS = 'omr.answerKeys';
const K_HISTORY = 'omr.history';
const K_EXAMS = 'omr.exams';
const DEFAULT_EXAM = 'default';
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

// ---------- đợt kiểm tra (chỉ khi lưu trên máy) ----------
// Mỗi đợt có đáp án và danh sách phiếu riêng. Phiếu không có trường exam (bản cũ, hoặc chấm
// ở chế độ Google Sheets) thuộc đợt mặc định; chế độ Google Sheets chỉ dùng đợt mặc định này.
const examOf = (r) => r.exam ?? DEFAULT_EXAM;
const allRecords = () => load(K_HISTORY, []);
const keysKey = (id) => (id === DEFAULT_EXAM ? K_KEYS : `${K_KEYS}.${id}`);

export function getExams() {
  const list = load(K_EXAMS, []);
  const needDefault = !list.length || (!list.some((e) => e.id === DEFAULT_EXAM) && allRecords().some((r) => examOf(r) === DEFAULT_EXAM));
  return needDefault ? [...list, { id: DEFAULT_EXAM, name: 'Đợt 1' }] : list; // mới trước
}

export function currentExam() {
  if (!isLocal()) return { id: DEFAULT_EXAM, name: '' };
  const list = getExams();
  return list.find((e) => e.id === getSettings().examId) ?? list[0];
}

export const selectExam = (id) => setSettings({ ...getSettings(), examId: id });

function checkExamName(name, exceptId) {
  const n = name.trim().replace(/\s+/g, ' ');
  if (!n) throw new Error('Chưa nhập tên đợt');
  if (getExams().some((e) => e.id !== exceptId && e.name.toLowerCase() === n.toLowerCase())) throw new Error(`Đã có đợt "${n}"`);
  return n;
}

/** Tạo đợt mới và chọn luôn đợt đó */
export function addExam(name) {
  const exam = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name: checkExamName(name) };
  save(K_EXAMS, [exam, ...getExams()]);
  selectExam(exam.id);
  return exam;
}

export function renameExam(id, name) {
  const n = checkExamName(name, id);
  save(K_EXAMS, getExams().map((e) => (e.id === id ? { ...e, name: n } : e)));
}

/** Xoá đợt cùng đáp án và mọi phiếu của đợt */
export function deleteExam(id) {
  const rest = getExams().filter((e) => e.id !== id);
  if (!rest.length) throw new Error('Phải còn ít nhất 1 đợt');
  setHistory(allRecords().filter((r) => examOf(r) !== id));
  localStorage.removeItem(keysKey(id));
  save(K_EXAMS, rest);
}

export const countRecords = (id) => allRecords().filter((r) => examOf(r) === id).length;

export const getAnswerKeys = (id = currentExam().id) => load(keysKey(id), null); // { name, loadedAt, keys }
export const setAnswerKeys = (v) => save(keysKey(currentExam().id), v);

/** Phiếu của đợt đang chọn, mới trước */
export function getHistory() {
  const { id } = currentExam();
  return allRecords().filter((r) => examOf(r) === id);
}
// Phiếu chưa gửi chỉ có trên máy này nên không bao giờ tự xoá
const setHistory = (h) => save(K_HISTORY, h.filter((r, i) => i < MAX_HISTORY || r.status !== 'sent'));

/** Thêm bản ghi mới (đầu danh sách). Trả về bản ghi. */
export function addRecord(record) {
  const local = isLocal();
  const exam = currentExam().id;
  // Lưu trên máy: chấm lại cùng SBD trong cùng đợt thì thay bản cũ
  const h = allRecords().filter((r) => !local || examOf(r) !== exam || r.sbd !== record.sbd);
  const rec = { ...record, exam, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, status: local ? 'local' : 'pending', error: '' };
  h.unshift(rec);
  setHistory(h);
  return rec;
}

function updateRecord(id, patch) {
  const h = allRecords();
  const i = h.findIndex((r) => r.id === id);
  if (i >= 0) { h[i] = { ...h[i], ...patch }; setHistory(h); }
}

export function clearSent() {
  setHistory(allRecords().filter((r) => r.status !== 'sent'));
}

/** Xoá mọi phiếu của đợt đang chọn */
export function clearAll() {
  const { id } = currentExam();
  setHistory(allRecords().filter((r) => examOf(r) !== id));
}

const isPending = (r) => r.status === 'pending' || r.status === 'error';
/** Số phiếu đang chờ gửi (luôn là 0 khi chỉ lưu trên máy) */
export const pendingCount = () => (isLocal() ? 0 : allRecords().filter(isPending).length);

/** Đưa các phiếu chỉ lưu trên máy (đợt mặc định) vào hàng đợi gửi. Đợt khác không gửi vì sẽ ghi đè nhau trên Sheets. */
export function queueLocal() {
  setHistory(allRecords().map((r) => (r.status === 'local' && examOf(r) === DEFAULT_EXAM ? { ...r, status: 'pending' } : r)));
}

/** SBD đã được chấm trước đó (trong đợt đang chọn)? */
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
    const pending = allRecords().filter(isPending).reverse(); // cũ trước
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
