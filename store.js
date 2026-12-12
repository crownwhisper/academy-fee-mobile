// 학원비 정리 (휴대폰) - 저장 담당
// 기록은 휴대폰 크롬 안의 데이터베이스(IndexedDB)에 저장한다.
//   months 칸: 달마다 한 줄 (키 "2026-12" → { kids: [...] })
//   meta 칸:   아이 목록, 마지막 백업 시각, 백업 파일 위치 같은 앱 설정
// 백업은 모든 달을 md 파일 하나로 만들어 휴대폰의 다른 폴더에 저장한다.
'use strict';

const Store = (() => {
  const DB_NAME = 'academy-fee';
  let dbPromise = null;

  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('months')) db.createObjectStore('months');
          if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }

  // 한 번의 작업(읽기 또는 쓰기)을 끝까지 기다린다
  async function run(stores, mode, work) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      let result;
      Promise.resolve(work(tx)).then((r) => { result = r; }, reject);
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('저장 취소됨'));
    });
  }
  const req2p = (req) => new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  // ---------- 달 기록 ----------
  const hasContent = (month) => month.kids.some((k) => k.rows.length || String(k.memo || '').trim());

  const getMonth = (ym) => run('months', 'readonly', (tx) => req2p(tx.objectStore('months').get(ym)));
  const listMonths = () => run('months', 'readonly', (tx) => req2p(tx.objectStore('months').getAllKeys()))
    .then((keys) => keys.sort());
  async function allMonths() {
    return run('months', 'readonly', async (tx) => {
      const s = tx.objectStore('months');
      const [keys, values] = await Promise.all([req2p(s.getAllKeys()), req2p(s.getAll())]);
      return keys.map((k, i) => [k, values[i]]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    });
  }
  // 내용이 비면 그 달 기록을 지운다 (빈 달은 목록·지난달 불러오기에 나오지 않게)
  function putMonth(ym, month) {
    return run(['months', 'meta'], 'readwrite', (tx) => {
      const s = tx.objectStore('months');
      if (hasContent(month)) s.put(month, ym);
      else s.delete(ym);
      tx.objectStore('meta').put(true, 'changedSinceBackup');
    });
  }

  // ---------- 설정 ----------
  const getMeta = (key) => run('meta', 'readonly', (tx) => req2p(tx.objectStore('meta').get(key)));
  const setMeta = (key, value) => run('meta', 'readwrite', (tx) => { tx.objectStore('meta').put(value, key); });

  async function getChildren() {
    return (await getMeta('children')) || [];
  }
  function setChildren(children) {
    return run('meta', 'readwrite', (tx) => {
      const s = tx.objectStore('meta');
      s.put(children, 'children');
      s.put(true, 'changedSinceBackup');
    });
  }
  // 이름 바꾸기는 지난 달 기록까지 모두 바꾼다
  function renameChild(from, to) {
    return run(['months', 'meta'], 'readwrite', async (tx) => {
      const ms = tx.objectStore('months');
      const meta = tx.objectStore('meta');
      const [keys, values, children] = await Promise.all([
        req2p(ms.getAllKeys()), req2p(ms.getAll()), req2p(meta.get('children')),
      ]);
      values.forEach((m, i) => {
        let hit = false;
        for (const k of m.kids) if (k.name === from) { k.name = to; hit = true; }
        if (hit) ms.put(m, keys[i]);
      });
      meta.put((children || []).map((x) => (x === from ? to : x)), 'children');
      meta.put(true, 'changedSinceBackup');
    });
  }

  // 백업을 불러오면 지금 기록을 모두 지우고 백업 내용으로 바꾼다
  function replaceAll(backup) {
    return run(['months', 'meta'], 'readwrite', (tx) => {
      const ms = tx.objectStore('months');
      ms.clear();
      for (const [ym, month] of Object.entries(backup.months)) if (hasContent(month)) ms.put(month, ym);
      const meta = tx.objectStore('meta');
      meta.put(backup.children, 'children');
      meta.put(false, 'changedSinceBackup');
    });
  }

  // ---------- md 변환 (PC 버전 server.js와 같은 표 모양) ----------
  const COLS = ['과목', '학원', '금액', '수단', '결제일', '상태', '이월', '충전', '사용', '남음', '메모'];
  const cellOut = (v) => String(v ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
  const num = (s) => {
    const t = String(s ?? '').replace(/[^\d-]/g, '');
    return t === '' || t === '-' ? 0 : Number(t);
  };
  function splitRow(line) {
    let s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
    return s.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim());
  }

  function monthToMarkdown(ym, month) {
    const [y, m] = ym.split('-');
    const out = [`# ${y}년 ${Number(m)}월 학원비`, ''];
    for (const kid of month.kids) {
      if (!kid.rows.length && !String(kid.memo || '').trim()) continue;
      out.push(`## ${kid.name}`, '');
      out.push(`| ${COLS.join(' | ')} |`, `|${COLS.map(() => '---').join('|')}|`);
      for (const r of kid.rows) {
        const c = r.count;
        const remain = c ? (num(r.carry) + num(r.charge) - num(r.used)) : '';
        out.push('| ' + [
          r.subject, r.academy, num(r.amount).toLocaleString('ko-KR'), r.method, r.payDate, r.status,
          c ? num(r.carry) : '', c ? num(r.charge) : '', c ? num(r.used) : '', remain, r.memo,
        ].map(cellOut).join(' | ') + ' |');
      }
      out.push('');
      const memo = String(kid.memo || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (memo.length) out.push(...memo.map((l) => `- ${l}`), '');
    }
    return out.join('\n');
  }

  function parseMonthMarkdown(text) {
    const kids = [];
    let cur = null, header = null, memo = [];
    const finish = () => { if (cur) cur.memo = memo.join('\n'); };
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (line.startsWith('## ')) {
        finish();
        cur = { name: line.slice(3).trim(), rows: [], memo: '' };
        kids.push(cur);
        header = null;
        memo = [];
        continue;
      }
      if (!cur || !line || line.startsWith('# ')) continue;
      if (line.startsWith('|')) {
        const cells = splitRow(line);
        if (!header) { header = cells; continue; }
        if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
        const get = (k) => (header.indexOf(k) >= 0 ? cells[header.indexOf(k)] ?? '' : '');
        const count = ['이월', '충전', '사용'].some((k) => get(k) !== '');
        const status = ['완료', '미결제', '쉼'].includes(get('상태')) ? get('상태') : '미결제';
        cur.rows.push({
          subject: get('과목'), academy: get('학원'), amount: num(get('금액')), method: get('수단'),
          payDate: get('결제일'), status, count,
          carry: count ? num(get('이월')) : 0, charge: count ? num(get('충전')) : 0, used: count ? num(get('사용')) : 0,
          memo: get('메모'),
        });
        continue;
      }
      memo.push(line.replace(/^[-*]\s+/, ''));
    }
    finish();
    return { kids };
  }

  // ---------- 백업 파일 (모든 달을 md 하나로) ----------
  const BACKUP_TITLE = '# 학원비 백업';
  const MONTH_HEAD = /^# (\d{4})년 (\d{1,2})월 학원비\s*$/;

  async function buildBackup() {
    const [children, months] = await Promise.all([getChildren(), allMonths()]);
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ` +
      `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const out = [
      BACKUP_TITLE, '',
      `저장한 때: ${stamp}`,
      `들어 있는 달: ${months.length}개월`, '',
      '## 아이 목록', '',
      ...children.map((c) => `- ${c}`), '',
      '---', '',
    ];
    for (const [ym, month] of months) out.push(monthToMarkdown(ym, month), '---', '');
    return { text: out.join('\n'), monthCount: months.length };
  }

  // 백업 파일 내용을 읽는다. 백업 파일이 아니면 오류.
  function parseBackup(text) {
    const lines = String(text).replace(/^﻿/, '').split(/\r?\n/);
    if (!lines.some((l) => l.trim() === BACKUP_TITLE)) {
      throw new Error('학원비 백업 파일이 아닙니다. 앱에서 [내보내기]로 만든 파일을 골라 주세요.');
    }
    const children = [];
    const months = {};
    let savedAt = '';
    let inKids = false;
    let curYm = null;
    let buf = [];
    const flushMonth = () => {
      if (curYm) months[curYm] = parseMonthMarkdown(buf.join('\n'));
      buf = [];
    };
    for (const raw of lines) {
      const line = raw.trim();
      const mh = line.match(MONTH_HEAD);
      if (mh) {
        flushMonth();
        curYm = `${mh[1]}-${String(mh[2]).padStart(2, '0')}`;
        inKids = false;
        continue;
      }
      if (curYm) {
        if (line !== '---') buf.push(raw);
        continue;
      }
      if (line.startsWith('저장한 때:')) savedAt = line.slice(6).trim();
      else if (line === '## 아이 목록') inKids = true;
      else if (inKids && /^[-*]\s+/.test(line)) children.push(line.replace(/^[-*]\s+/, '').trim());
      else if (line.startsWith('#') || line === '---') inKids = false;
    }
    flushMonth();
    // 아이 목록에 없더라도 기록에 나온 이름은 목록에 넣는다
    for (const m of Object.values(months)) for (const k of m.kids) if (!children.includes(k.name)) children.push(k.name);
    return { children, months, savedAt, monthCount: Object.keys(months).length };
  }

  // 휴대폰 저장공간이 모자랄 때 크롬이 이 기록을 지우지 않도록 요청
  async function askPersist() {
    if (!navigator.storage || !navigator.storage.persist) return null;
    if (await navigator.storage.persisted()) return true;
    return navigator.storage.persist();
  }

  return {
    getMonth, putMonth, listMonths, allMonths, hasContent,
    getMeta, setMeta, getChildren, setChildren, renameChild,
    replaceAll, buildBackup, parseBackup, askPersist,
  };
})();
