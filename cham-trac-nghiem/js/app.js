import { TEMPLATE as T } from './template.js';
import { rgbaToGray, locateSheet, scanImage } from './omr.js';
import { parseAnswerCSV, grade, answersFromRead, parseSBD, fmtP1, fmtP2 } from './grading.js';
import * as store from './store.js';
import { buildXlsx, fileName } from './export.js';

const $ = (s) => document.querySelector(s);
const P1L = ['A', 'B', 'C', 'D'];
const P2L = ['D', 'S'];
const P2N = { D: 'Đ', S: 'S' };

// ================= điều hướng =================
function show(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
  if (id === 'scan') startCamera(); else stopLoop();
  if (id === 'history') renderHistory();
  if (id === 'settings') renderSettings();
  if (id === 'exams') renderExams();
}
document.querySelectorAll('.back').forEach((b) => b.addEventListener('click', () => show('scan')));
$('#btnHistory').addEventListener('click', () => show('history'));
$('#btnSettings').addEventListener('click', () => show('settings'));

document.querySelectorAll('.open-exams, #btnExam').forEach((b) => b.addEventListener('click', () => show('exams')));

let toastTimer;
function toast(msg, ms = 2500) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

function updateBadge() {
  const n = store.pendingCount();
  $('#badge').hidden = n === 0;
  $('#badge').textContent = n;
}

/** Tên đợt đang chấm ở các màn hình (ẩn khi dùng Google Sheets) */
function updateExam() {
  const local = store.isLocal(), { name } = store.currentExam();
  $('#btnExam').textContent = `Đợt: ${name} ▾`;
  document.querySelectorAll('.exam-name').forEach((e) => { e.textContent = name; });
  $('#btnExam').hidden = $('#setExam').hidden = $('#histExam').hidden = $('#rvExam').hidden = !local;
}

function updateBanner() {
  updateExam();
  const b = $('#setupBanner');
  const msgs = [];
  if (!store.getAnswerKeys()) msgs.push(store.isLocal() ? 'Đợt này chưa có file đáp án.' : 'Chưa có file đáp án.');
  if (!store.isLocal() && !store.getSettings().url) msgs.push('Chưa kết nối Google Sheets.');
  b.hidden = !msgs.length;
  b.innerHTML = msgs.length ? `${msgs.join(' ')}<br><button id="goSettings">Mở Cài đặt</button>` : '';
  if (msgs.length) $('#goSettings').onclick = () => show('settings');
}

// ================= camera =================
const video = $('#video');
const overlay = $('#overlay');
const work = $('#work');
const params = new URLSearchParams(location.search);
const testImgUrl = params.get('testimg'); // chế độ thử: dùng ảnh thay camera
let testImg = null;
let stream = null, track = null, loopTimer = null, busy = false;
let stable = 0, lastCorners = null;

function setStatus(text, cls = '') {
  const s = $('#status');
  s.textContent = text; s.className = 'status ' + cls;
}

async function startCamera() {
  updateBanner();
  updateBadge();
  if (testImgUrl) {
    if (!testImg) {
      testImg = new Image();
      testImg.src = testImgUrl;
      await testImg.decode().catch(() => setStatus('Không tải được ảnh thử', 'bad'));
      const cam = document.querySelector('.camera');
      cam.style.background = `#000 url("${testImgUrl}") center / cover no-repeat`;
      video.hidden = true;
    }
    startLoop();
    return;
  }
  if (stream) { startLoop(); return; }
  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus('Trình duyệt không hỗ trợ camera (cần mở bằng HTTPS)', 'bad');
    return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    video.srcObject = stream;
    await video.play();
    track = stream.getVideoTracks()[0];
    const caps = track.getCapabilities?.() || {};
    $('#btnTorch').hidden = !caps.torch;
    if (caps.focusMode?.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
    startLoop();
  } catch (e) {
    setStatus('Không mở được camera: ' + (e.message || e.name), 'bad');
  }
}

function frameSize() {
  if (testImg) return [testImg.naturalWidth, testImg.naturalHeight];
  return [video.videoWidth, video.videoHeight];
}

/** Vẽ khung hình hiện tại vào canvas làm việc, trả về ảnh xám. */
function grabGray(maxSide) {
  const [fw, fh] = frameSize();
  if (!fw || !fh) return null;
  const k = Math.min(1, maxSide / Math.max(fw, fh));
  const w = Math.round(fw * k), h = Math.round(fh * k);
  work.width = w; work.height = h;
  const ctx = work.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(testImg || video, 0, 0, w, h);
  const id = ctx.getImageData(0, 0, w, h);
  return { gray: rgbaToGray(id.data, w, h), k };
}

function startLoop() {
  stopLoop();
  stable = 0; lastCorners = null;
  setStatus('Đưa phiếu vào khung');
  loopTimer = setInterval(tick, 160);
}
function stopLoop() { clearInterval(loopTimer); loopTimer = null; }

function drawOverlay(corners, k, good) {
  const [fw, fh] = frameSize();
  const ow = overlay.clientWidth, oh = overlay.clientHeight;
  overlay.width = ow * devicePixelRatio; overlay.height = oh * devicePixelRatio;
  const ctx = overlay.getContext('2d');
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  if (!corners) return;
  // video dùng object-fit: cover
  const s = Math.max(ow / fw, oh / fh);
  const ox = (ow - fw * s) / 2, oy = (oh - fh * s) / 2;
  const P = corners.map(([x, y]) => [(ox + (x / k) * s) * devicePixelRatio, (oy + (y / k) * s) * devicePixelRatio]);
  ctx.lineWidth = 4 * devicePixelRatio;
  ctx.strokeStyle = good ? '#22c55e' : '#facc15';
  ctx.fillStyle = good ? 'rgba(34,197,94,.15)' : 'rgba(250,204,21,.12)';
  ctx.beginPath();
  P.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath(); ctx.fill(); ctx.stroke();
}

function tick() {
  if (busy) return;
  const g = grabGray(800);
  if (!g) return;
  const loc = locateSheet(g.gray, { refine: false, maxSide: 800 });
  if (!loc) {
    stable = 0; lastCorners = null;
    drawOverlay(null);
    setStatus('Đưa phiếu vào khung (thấy rõ 4 ô vuông đen ở góc)');
    return;
  }
  const c = loc.corners;
  const diag = Math.hypot(g.gray.width, g.gray.height);
  const moved = lastCorners ? Math.max(...c.map((p, i) => Math.hypot(p[0] - lastCorners[i][0], p[1] - lastCorners[i][1]))) : Infinity;
  stable = moved < diag * 0.012 ? stable + 1 : 0;
  lastCorners = c;
  // phiếu đủ lớn trong ảnh?
  const width = Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]);
  const big = width > Math.max(g.gray.width, g.gray.height) * 0.45 || width > Math.min(g.gray.width, g.gray.height) * 0.7;
  drawOverlay(c, g.k, big);
  if (!big) { setStatus('Đưa điện thoại lại gần phiếu hơn'); stable = 0; return; }
  if (!$('#autoCapture').checked) { setStatus('Đã thấy phiếu — bấm nút chụp', 'good'); return; }
  setStatus(stable >= 3 ? 'Đang chụp…' : 'Giữ yên…', 'good');
  if (stable >= 3) capture();
}

async function capture() {
  if (busy) return;
  busy = true;
  $('#btnShutter').classList.add('busy');
  try {
    await new Promise((r) => setTimeout(r, 30));
    const g = grabGray(4096);
    if (!g) throw new Error('Chưa có hình từ camera');
    const res = scanImage(g.gray, { maxSide: 1000 });
    if (!res.ok) {
      setStatus(res.reason, 'bad');
      stable = 0;
      return;
    }
    if (navigator.vibrate) navigator.vibrate(60);
    openReview(res);
  } catch (e) {
    setStatus('Lỗi: ' + (e.message || e), 'bad');
  } finally {
    busy = false;
    $('#btnShutter').classList.remove('busy');
  }
}

$('#btnShutter').addEventListener('click', capture);
$('#btnTorch').addEventListener('click', async () => {
  const b = $('#btnTorch');
  const on = !b.classList.contains('on');
  try { await track.applyConstraints({ advanced: [{ torch: on }] }); b.classList.toggle('on', on); } catch { /* không hỗ trợ */ }
});
$('#autoCapture').addEventListener('change', (e) => {
  const s = store.getSettings(); s.autoCapture = e.target.checked; store.setSettings(s);
});

// ================= xác nhận =================
let cur = null; // { read, warped, answers, sbd, made, flags }

function openReview(res) {
  const read = res.read;
  cur = {
    read,
    warped: res.warped,
    answers: answersFromRead(read),
    sbd: read.sbd.value,
    made: read.made.value,
    // câu cần xem lại: đọc không chắc chắn / tô nhiều ô / bỏ trống
    flags: {
      p1: read.part1.map((g) => g.status !== 'ok'),
      p2: read.part2.map((q) => q.map((g) => g.status !== 'ok')),
    },
  };
  $('#rvSBD').value = cur.sbd;
  $('#rvMade').value = cur.made;
  $('#sheetWrap').classList.remove('zoom');
  stopLoop();
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === 'review'));
  $('#review .page-body').scrollTop = 0;
  renderReview();
}

function currentKey() {
  const ak = store.getAnswerKeys();
  return ak?.keys?.[cur.made] || null;
}

function renderReview() {
  const key = currentKey();
  const g = key ? grade(key, cur.answers) : null;
  $('#rvTotal').textContent = g ? g.total.toFixed(2).replace(/\.?0+$/, '') : '–';
  $('#rvP1').textContent = g ? `${g.p1Correct}/24 câu = ${g.p1Score}đ` : '–';
  $('#rvP2').textContent = g ? `${g.p2Score}đ` : '–';

  const issues = [];
  const sb = parseSBD(cur.sbd);
  $('#rvSBD').classList.toggle('invalid', !!sb.error);
  $('#rvSBDInfo').textContent = sb.error ? '' : `Khối ${sb.khoi} · Lớp ${sb.lop} · STT ${sb.stt}`;
  if (sb.error) issues.push(['err', sb.error + ' — sửa ô SBD.']);
  if (!store.getAnswerKeys()) issues.push(['err', 'Chưa có file đáp án — vào Cài đặt để tải lên.']);
  else if (!key) issues.push(['err', `Không có mã đề "${cur.made}" trong file đáp án — sửa ô Mã đề.`]);
  $('#rvMade').classList.toggle('invalid', !key);
  const khoiRead = cur.read.khoi.value;
  if (!sb.error && khoiRead !== '?' && khoiRead !== sb.khoi) {
    issues.push(['warn', `Cột KHỐI trên phiếu tô ${khoiRead}, nhưng SBD là khối ${sb.khoi}.`]);
  }
  const prev = !sb.error && store.findBySBD(cur.sbd);
  if (prev) issues.push(['warn', `SBD ${cur.sbd} đã chấm lúc ${new Date(prev.time).toLocaleString('vi-VN')} (${prev.total}đ). Lưu sẽ ghi đè điểm cũ.`]);
  const nFlag = cur.flags.p1.filter(Boolean).length + cur.flags.p2.flat().filter(Boolean).length;
  if (nFlag) issues.push(['warn', `${nFlag} câu cần xem lại (ô vàng): bỏ trống, tô nhiều ô hoặc tô mờ.`]);
  $('#rvIssues').innerHTML = issues.map(([c, m]) => `<li class="${c}">${m}</li>`).join('');
  $('#btnSave').disabled = issues.some(([c]) => c === 'err');

  renderEditor(key, g);
  drawSheet(key);
}

function chip(label, { sel, isKey, hasKey }) {
  const cls = ['chip', sel && 'sel', isKey && 'key', sel && !hasKey && 'nokey'].filter(Boolean).join(' ');
  return `<button class="${cls}">${label}</button>`;
}

function renderEditor(key) {
  const p1 = $('#edP1');
  p1.innerHTML = cur.answers.p1.map((a, q) => `<div class="q${cur.flags.p1[q] ? ' warn' : ''}" data-q="${q}">
      <span class="n">${q + 1}</span>
      ${P1L.map((L) => chip(L, { sel: a === L, isKey: key && key.p1[q] === L, hasKey: !!key })).join('')}
    </div>`).join('');
  p1.querySelectorAll('.q').forEach((row) => row.querySelectorAll('.chip').forEach((b, i) => {
    b.onclick = () => {
      const q = +row.dataset.q;
      cur.answers.p1[q] = cur.answers.p1[q] === P1L[i] ? null : P1L[i];
      cur.flags.p1[q] = false;
      renderReview();
    };
  }));
  const p2 = $('#edP2');
  p2.innerHTML = cur.answers.p2.map((items, q) => `<div class="q2"><div class="title"><span>Câu ${q + 1}</span>
      <span class="muted">Đúng · Sai</span></div>
      ${items.map((a, i) => `<div class="q${cur.flags.p2[q][i] ? ' warn' : ''}" data-q="${q}" data-i="${i}">
        <span class="n">${'abcd'[i]})</span>
        ${P2L.map((L) => chip(P2N[L], { sel: a === L, isKey: key && key.p2[q][i] === L, hasKey: !!key })).join('')}
      </div>`).join('')}</div>`).join('');
  p2.querySelectorAll('.q').forEach((row) => row.querySelectorAll('.chip').forEach((b, j) => {
    b.onclick = () => {
      const q = +row.dataset.q, i = +row.dataset.i;
      cur.answers.p2[q][i] = cur.answers.p2[q][i] === P2L[j] ? null : P2L[j];
      cur.flags.p2[q][i] = false;
      renderReview();
    };
  }));
}

function drawSheet(key) {
  const cv = $('#sheetCanvas');
  const { width: W, height: H, data } = cur.warped;
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  const id = ctx.createImageData(W, H);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    id.data[j] = id.data[j + 1] = id.data[j + 2] = data[i]; id.data[j + 3] = 255;
  }
  ctx.putImageData(id, 0, 0);
  const R = T.bubbleRadius + 3;
  const ring = ([x, y], color, width = 4, dash = []) => {
    ctx.setLineDash(dash); ctx.lineWidth = width; ctx.strokeStyle = color;
    ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  };
  const warnBox = (pts) => {
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    ctx.fillStyle = 'rgba(245,158,11,.25)';
    ctx.fillRect(Math.min(...xs) - R - 3, Math.min(...ys) - R - 3, Math.max(...xs) - Math.min(...xs) + 2 * R + 6, Math.max(...ys) - Math.min(...ys) + 2 * R + 6);
  };
  // SBD + mã đề: khoanh chữ số đang dùng
  [...cur.sbd].forEach((d, c) => { if (/\d/.test(d) && T.sbd[c]) ring(T.sbd[c][+d], '#2563eb'); });
  [...cur.made].forEach((d, c) => { if (/\d/.test(d) && T.made[c]) ring(T.made[c][+d], '#2563eb'); });
  cur.read.sbd.cols.forEach((g, c) => { if (g.status !== 'ok') warnBox(T.sbd[c]); });
  // Phần I
  cur.answers.p1.forEach((a, q) => {
    const pts = T.part1[q];
    if (cur.flags.p1[q]) warnBox(pts);
    const k = key ? P1L.indexOf(key.p1[q]) : -1;
    const s = a ? P1L.indexOf(a) : -1;
    if (s >= 0) ring(pts[s], !key ? '#334155' : s === k ? '#16a34a' : '#dc2626');
    if (k >= 0 && s !== k) ring(pts[k], '#16a34a', 3, [6, 4]);
  });
  // Phần II
  cur.answers.p2.forEach((items, q) => items.forEach((a, i) => {
    const pts = T.part2[q][i];
    if (cur.flags.p2[q][i]) warnBox(pts);
    const k = key ? P2L.indexOf(key.p2[q][i]) : -1;
    const s = a ? P2L.indexOf(a) : -1;
    if (s >= 0) ring(pts[s], !key ? '#334155' : s === k ? '#16a34a' : '#dc2626');
    if (k >= 0 && s !== k) ring(pts[k], '#16a34a', 3, [6, 4]);
  }));
}

$('#sheetCanvas').addEventListener('click', () => $('#sheetWrap').classList.toggle('zoom'));
$('#rvSBD').addEventListener('input', (e) => { cur.sbd = e.target.value.replace(/\D/g, '').slice(0, 6); e.target.value = cur.sbd; renderReview(); });
$('#rvMade').addEventListener('input', (e) => { cur.made = e.target.value.replace(/\D/g, '').slice(0, 4); e.target.value = cur.made; renderReview(); });
$('#btnRetake').addEventListener('click', () => show('scan'));

$('#btnSave').addEventListener('click', () => {
  const key = currentKey();
  const sb = parseSBD(cur.sbd);
  if (!key || sb.error) return;
  const g = grade(key, cur.answers);
  let rec;
  try {
    rec = store.addRecord({
      sbd: cur.sbd, khoi: sb.khoi, lop: sb.lop, stt: sb.stt, made: cur.made,
      p1Score: g.p1Score, p2Score: g.p2Score, total: g.total, p1Correct: g.p1Correct,
      p1Answers: fmtP1(cur.answers.p1), p2Answers: fmtP2(cur.answers.p2),
      time: new Date().toISOString(),
    });
  } catch {
    toast('Bộ nhớ trình duyệt đã đầy, phiếu CHƯA được lưu. Vào Đã chấm, tải file Excel rồi xoá bớt phiếu cũ.', 7000);
    return;
  }
  navigator.storage?.persist?.().catch(() => {}); // xin trình duyệt đừng tự dọn dữ liệu
  const examName = store.currentExam().name;
  toast(`Đã lưu SBD ${rec.sbd}: ${rec.total} điểm${examName ? ` (${examName})` : ''}`);
  cur = null;
  show('scan');
  store.flushQueue(updateBadge).then(({ failed }) => {
    updateBadge();
    if (failed) toast('Chưa gửi được lên Google Sheets — sẽ gửi lại sau (xem Lịch sử)', 4000);
  });
});

// ================= cài đặt =================
function renderMode() {
  const { mode } = store.getSettings();
  document.querySelectorAll('input[name=mode]').forEach((r) => { r.checked = r.value === mode; });
  $('#sheetsForm').hidden = mode !== 'sheets';
  $('#localNote').hidden = mode !== 'local';
  updateExam();
  const ak = store.getAnswerKeys();
  $('#csvStatus').textContent = ak
    ? `Đang dùng: ${ak.name} — ${Object.keys(ak.keys).length} mã đề (${Object.keys(ak.keys).slice(0, 6).join(', ')}…)`
    : 'Chưa tải file đáp án.';
}
document.querySelectorAll('input[name=mode]').forEach((r) => r.addEventListener('change', () => {
  store.setSettings({ ...store.getSettings(), mode: r.value });
  renderMode();
}));
function renderSettings() {
  const s = store.getSettings();
  renderMode();
  $('#setUrl').value = s.url;
  $('#setKey').value = s.key;
  $('#pingStatus').textContent = '';
}
$('#csvFile').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const keys = parseAnswerCSV(await f.text());
    store.setAnswerKeys({ name: f.name, loadedAt: Date.now(), keys });
    toast(`Đã tải ${Object.keys(keys).length} mã đề`);
  } catch (err) {
    toast('File đáp án lỗi: ' + err.message, 5000);
  }
  e.target.value = '';
  renderSettings();
});
function saveSettingsFromForm() {
  const s = store.getSettings();
  s.url = $('#setUrl').value.trim();
  s.key = $('#setKey').value.trim();
  store.setSettings(s);
}
$('#btnSaveSettings').addEventListener('click', () => { saveSettingsFromForm(); toast('Đã lưu cài đặt'); });
$('#btnPing').addEventListener('click', async () => {
  saveSettingsFromForm();
  const el = $('#pingStatus');
  el.textContent = 'Đang kiểm tra…';
  try {
    const r = await store.ping();
    el.textContent = `✔ Kết nối được với file "${r.sheet}"`;
  } catch (e) {
    el.textContent = '✘ ' + e.message;
  }
});

// ================= đợt kiểm tra =================
function renderExams() {
  const cur = store.currentExam().id, exams = store.getExams();
  $('#examList').replaceChildren(...exams.map((ex) => {
    const n = store.countRecords(ex.id), ak = store.getAnswerKeys(ex.id);
    const li = document.createElement('li');
    li.classList.toggle('on', ex.id === cur);
    li.innerHTML = `<button class="pick"><b></b><br><span class="muted"></span></button>
      <div class="ops"><button class="ren">Đổi tên</button><button class="del">Xoá đợt</button></div>`;
    // tên đợt, tên file do người dùng nhập → textContent
    li.querySelector('b').textContent = ex.name + (ex.id === cur ? ' (đang chấm)' : '');
    li.querySelector('.muted').textContent = `${n} phiếu · ${ak ? `Đáp án: ${ak.name}` : 'Chưa có file đáp án'}`;
    li.querySelector('.pick').onclick = () => { store.selectExam(ex.id); show('scan'); toast(`Đang chấm: ${ex.name}`); };
    li.querySelector('.ren').onclick = () => {
      const name = prompt('Tên đợt kiểm tra', ex.name);
      if (name !== null) tryExam(() => store.renameExam(ex.id, name.slice(0, 40)));
    };
    const del = li.querySelector('.del');
    del.disabled = exams.length < 2;
    del.onclick = () => {
      if (confirm(`Xoá đợt "${ex.name}" cùng file đáp án và ${n} phiếu đã chấm? Không khôi phục được. Hãy chắc chắn đã tải file Excel về.`)) {
        tryExam(() => store.deleteExam(ex.id));
      }
    };
    return li;
  }));
}
function tryExam(fn) {
  try { fn(); renderExams(); return true; } catch (e) { toast(e.message, 4000); return false; }
}
$('#examForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('#examName');
  if (!tryExam(() => store.addExam(input.value))) return;
  input.value = '';
  show('settings'); // đợt mới cần file đáp án
  toast(`Đã tạo đợt "${store.currentExam().name}". Hãy tải file đáp án của đợt này.`, 4000);
});

// ================= lịch sử =================
function renderHistory() {
  updateExam();
  const h = store.getHistory();
  const local = store.isLocal();
  const unsent = h.filter((r) => r.status !== 'sent').length;
  $('#histSummary').textContent = `${h.length} phiếu ${local ? 'trong đợt này' : 'trên máy này'}${local ? '' : ` · ${unsent} chưa gửi`}`;
  $('#btnExport').disabled = $('#btnClearAll').disabled = !h.length;
  $('#btnFlush').hidden = $('#btnClearSent').hidden = local;
  $('#btnClearAll').hidden = !local;
  const label = { local: 'Trên máy', sent: 'Đã gửi', pending: 'Chờ gửi', error: 'Lỗi gửi' };
  $('#histList').innerHTML = h.map((r) => `<li>
      <div class="main"><b>${r.sbd}</b> <span class="muted">Lớp ${r.khoi}-${r.lop} · Mã ${r.made}</span><br>
        <span class="tag ${r.status}">${label[r.status]}</span>
        <span class="muted">${new Date(r.time).toLocaleString('vi-VN')}</span>
        ${r.error ? `<div class="muted" style="color:#b91c1c">${r.error}</div>` : ''}</div>
      <div class="pt">${r.total}</div></li>`).join('') || '<p class="muted">Chưa có phiếu nào.</p>';
  updateBadge();
}
$('#btnExport').addEventListener('click', async () => {
  try {
    const name = fileName(store.currentExam().name);
    const file = new File([buildXlsx(store.getHistory())], name,
      { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    // iPhone mở app từ màn hình chính không tải file trực tiếp ổn định → dùng bảng chia sẻ (Lưu vào Tệp)
    if (navigator.standalone && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] });
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    toast(`Đã xuất ${name}`);
  } catch (e) {
    if (e.name !== 'AbortError') toast('Không xuất được file: ' + (e.message || e), 5000);
  }
});
$('#btnClearAll').addEventListener('click', () => {
  if (confirm(`Xoá ${store.getHistory().length} phiếu của đợt "${store.currentExam().name}"? Không khôi phục được. Hãy chắc chắn đã tải file Excel về.`)) {
    store.clearAll(); renderHistory();
  }
});
$('#btnFlush').addEventListener('click', async () => {
  $('#btnFlush').disabled = true;
  store.queueLocal();
  const r = await store.flushQueue(renderHistory);
  $('#btnFlush').disabled = false;
  renderHistory();
  toast(`Đã gửi ${r.sent} phiếu${r.failed ? `, ${r.failed} phiếu lỗi` : ''}`);
});
$('#btnClearSent').addEventListener('click', () => {
  if (confirm('Xoá khỏi máy các phiếu đã gửi lên Google Sheets? (Không ảnh hưởng dữ liệu trên Sheets)')) {
    store.clearSent(); renderHistory();
  }
});

// ================= khởi động =================
$('#autoCapture').checked = store.getSettings().autoCapture !== false;
window.addEventListener('online', () => store.flushQueue(updateBadge));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopLoop();
  else if ($('#scan').classList.contains('active')) startLoop();
});
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
show('scan');
if (store.pendingCount() && navigator.onLine) store.flushQueue(updateBadge);
