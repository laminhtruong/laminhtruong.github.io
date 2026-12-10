// Đọc file đáp án CSV và chấm điểm theo chuẩn Bộ GD 2025.

export const P1_COUNT = 24;
export const P2_COUNT = 4;
export const P1_POINT = 0.25;
// Phần II: số ý đúng (0..4) → điểm
export const P2_POINTS = [0, 0.1, 0.25, 0.5, 1];

const P1_LETTERS = ['A', 'B', 'C', 'D'];
const P2_LETTERS = ['D', 'S']; // Đúng / Sai
const ITEMS = ['a', 'b', 'c', 'd'];

/** CSV → { [maDe]: { p1: ['A',..24], p2: [['D','S',..4] x4] } } */
export function parseAnswerCSV(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) throw new Error('File đáp án trống');
  const head = lines[0].split(/[,;\t]/).map((h) => h.trim());
  const col = (name) => head.findIndex((h) => h.toLowerCase() === name.toLowerCase());
  const iMa = col('MaDe');
  if (iMa < 0) throw new Error('Thiếu cột MaDe');
  const iP1 = [], iP2 = [];
  for (let q = 1; q <= P1_COUNT; q++) {
    const i = col(`I.${q}`);
    if (i < 0) throw new Error(`Thiếu cột I.${q}`);
    iP1.push(i);
  }
  for (let q = 1; q <= P2_COUNT; q++) {
    iP2.push(ITEMS.map((it) => {
      const i = col(`II.${q}${it}`);
      if (i < 0) throw new Error(`Thiếu cột II.${q}${it}`);
      return i;
    }));
  }
  const keys = {};
  for (const line of lines.slice(1)) {
    const c = line.split(/[,;\t]/).map((v) => v.trim().toUpperCase());
    const ma = c[iMa];
    if (!ma) continue;
    const p1 = iP1.map((i) => c[i]);
    const p2 = iP2.map((q) => q.map((i) => (c[i] === 'Đ' ? 'D' : c[i])));
    p1.forEach((v, k) => {
      if (!P1_LETTERS.includes(v)) throw new Error(`Mã đề ${ma}, câu I.${k + 1}: đáp án "${v}" không hợp lệ`);
    });
    p2.flat().forEach((v) => {
      if (!P2_LETTERS.includes(v)) throw new Error(`Mã đề ${ma}, phần II: đáp án "${v}" không hợp lệ (cần D/S)`);
    });
    keys[ma] = { p1, p2 };
  }
  if (!Object.keys(keys).length) throw new Error('Không có mã đề nào trong file');
  return keys;
}

/**
 * Chấm bài.
 * answers: { p1: ['A'|null x24], p2: [['D'|'S'|null x4] x4] }
 */
export function grade(key, answers) {
  const p1 = answers.p1.map((a, i) => a === key.p1[i]);
  const p1Correct = p1.filter(Boolean).length;
  const p2 = answers.p2.map((q, qi) => q.map((a, i) => a === key.p2[qi][i]));
  const p2Counts = p2.map((q) => q.filter(Boolean).length);
  // tính theo phần trăm điểm để tránh sai số số thực
  const p1Cent = p1Correct * 25;
  const p2Cent = p2Counts.reduce((s, n) => s + Math.round(P2_POINTS[n] * 100), 0);
  return {
    p1, p1Correct, p2, p2Counts,
    p1Score: p1Cent / 100,
    p2Score: p2Cent / 100,
    total: (p1Cent + p2Cent) / 100,
  };
}

/** Kết quả đọc phiếu (omr.readSheet) → đáp án học sinh */
export function answersFromRead(read) {
  const pick = (g, letters) => (g.sel >= 0 && g.status !== 'multi' ? letters[g.sel] : null);
  return {
    p1: read.part1.map((g) => pick(g, P1_LETTERS)),
    p2: read.part2.map((q) => q.map((g) => pick(g, P2_LETTERS))),
  };
}

/** SBD KKLLSS → { khoi, lop, stt } hoặc lỗi */
export function parseSBD(sbd) {
  if (!/^\d{6}$/.test(sbd)) return { error: 'SBD phải gồm 6 chữ số' };
  const khoi = sbd.slice(0, 2), lop = sbd.slice(2, 4), stt = sbd.slice(4, 6);
  if (!['10', '11', '12'].includes(khoi)) return { error: `2 số đầu SBD (${khoi}) phải là khối 10, 11 hoặc 12` };
  if (lop === '00') return { error: 'Lớp không được là 00' };
  if (stt === '00') return { error: 'Số thứ tự không được là 00' };
  return { khoi, lop, stt };
}

export const fmtP1 = (p1) => p1.map((a) => a || '-').join('');
export const fmtP2 = (p2) => p2.map((q) => q.map((a) => (a === 'D' ? 'Đ' : a || '-')).join('')).join(' ');
