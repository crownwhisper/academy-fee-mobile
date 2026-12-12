// 학원비 정리 (휴대폰) - 화면 동작
// 계산 방식(합계·미결제·횟수 이월·지난달 불러오기)은 PC 버전과 같다.
'use strict';

const $ = (sel) => document.querySelector(sel);
const METHODS = ['카드', '서울페이', '계좌이체'];
const STATES = ['미결제', '완료', '쉼'];
const BACKUP_NAME = '학원비-백업.md';
const REMIND_DAYS = 7; // 수정한 뒤 이 날수가 지나도록 백업하지 않으면 알림

// ---------- 작은 도구 ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n = (v) => Number(v) || 0;
const won = (v) => n(v).toLocaleString('ko-KR') + '원';
const pad = (x) => String(x).padStart(2, '0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const thisMonth = () => todayStr().slice(0, 7);
const ymLabel = (ym) => { const [y, m] = ym.split('-'); return `${y}년 ${Number(m)}월`; };
const shiftYm = (ym, d) => {
  let [y, m] = ym.split('-').map(Number);
  m += d;
  while (m < 1) { m += 12; y--; }
  while (m > 12) { m -= 12; y++; }
  return `${y}-${pad(m)}`;
};
const shortDate = (d) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '');
const remainOf = (r) => n(r.carry) + n(r.charge) - n(r.used);
const blankRow = () => ({ subject: '', academy: '', amount: 0, method: '', payDate: '', status: '미결제', count: false, carry: 0, charge: 0, used: 0, memo: '' });
const isBlank = (r) => !r.subject.trim() && !r.academy.trim() && !n(r.amount) && !String(r.memo || '').trim();
const dateLabel = (t) => { const d = new Date(t); return `${d.getMonth() + 1}월 ${d.getDate()}일`; };
const daysSince = (t) => Math.floor((Date.now() - t) / 86400000);

// ---------- 상태 ----------
let children = []; // 아이 이름 순서
let months = []; // 기록이 있는 달 목록
let ym = thisMonth(); // 보고 있는 달
let month = { kids: [] }; // 보고 있는 달의 내용
let kidName = null; // 보고 있는 아이

const kidNames = () => {
  const names = [...children];
  for (const k of month.kids) if (!names.includes(k.name)) names.push(k.name);
  return names;
};
function kid() {
  let k = month.kids.find((x) => x.name === kidName);
  if (!k) { k = { name: kidName, rows: [], memo: '' }; month.kids.push(k); }
  return k;
}
const monthHasData = () => month.kids.some((k) => k.rows.length || String(k.memo || '').trim());

// ---------- 저장 (입력하면 바로 휴대폰에 저장) ----------
let saveTimer = null;
let dirty = false;
function monthBody(order = kidNames()) {
  return {
    kids: month.kids
      .filter((k) => k.rows.length || String(k.memo || '').trim())
      .sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name)),
  };
}
function changed() {
  dirty = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 300);
}
async function flush() {
  clearTimeout(saveTimer);
  if (!dirty) return;
  dirty = false;
  const body = monthBody();
  try {
    await Store.putMonth(ym, body);
    const has = Store.hasContent(body);
    if (has && !months.includes(ym)) { months.push(ym); months.sort(); }
    if (!has) months = months.filter((m) => m !== ym);
    refreshBackupDot();
  } catch (e) {
    dirty = true;
    toast('⚠ 저장하지 못했습니다: ' + e.message);
  }
}
// 앱을 내리거나 닫을 때 남은 내용 저장
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
window.addEventListener('pagehide', flush);

// ---------- 알림 (아래쪽에 잠깐 뜨는 글) ----------
let toastTimer;
function toast(msg, undo) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button>되돌리기</button>' : ''}`;
  t.hidden = false;
  if (undo) t.querySelector('button').onclick = () => { t.hidden = true; undo(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), undo ? 4000 : 2500);
}

// ---------- 아래에서 올라오는 창 ----------
// 휴대폰의 [뒤로] 버튼을 누르면 앱이 꺼지지 않고 창만 닫히도록 기록(history)을 쌓는다.
const layers = [];
function openLayer(el, onClose) {
  el.hidden = false;
  layers.push({ el, onClose });
  history.pushState({ depth: layers.length }, '');
  $('#sheet-bg').hidden = false;
}
function closeLayer() { if (layers.length) history.back(); }
window.addEventListener('popstate', () => {
  const depth = (history.state && history.state.depth) || 0;
  while (layers.length > depth) {
    const l = layers.pop();
    l.el.hidden = true;
    if (l.onClose) l.onClose();
  }
  $('#sheet-bg').hidden = layers.length === 0;
});
$('#sheet-bg').addEventListener('click', closeLayer);
if (history.state && history.state.depth) history.replaceState(null, '');

// 확인 창. 버튼 글자와 입력칸을 고를 수 있다. 확인하면 true(입력칸이 있으면 그 글자), 아니면 false/null.
function ask(message, { ok = '확인', cancel = '취소', input = null, danger = false } = {}) {
  return new Promise((resolve) => {
    const el = $('#dialog');
    el.innerHTML = `<div class="dlg-msg">${esc(message).replace(/\n/g, '<br>')}</div>
      ${input !== null ? `<input class="dlg-input" value="${esc(input)}">` : ''}
      <div class="dlg-btns"><button data-r="0">${esc(cancel)}</button>
      <button data-r="1" class="${danger ? 'danger' : 'primary'}">${esc(ok)}</button></div>`;
    let result = input !== null ? null : false;
    el.querySelectorAll('[data-r]').forEach((b) => (b.onclick = () => {
      if (b.dataset.r === '1') result = input !== null ? el.querySelector('.dlg-input').value : true;
      closeLayer();
    }));
    openLayer(el, () => resolve(result));
    const inp = el.querySelector('.dlg-input');
    if (inp) setTimeout(() => inp.focus(), 50);
  });
}

// ---------- 탭 ----------
let tab = 'month';
async function showTab(name) {
  tab = name;
  document.querySelectorAll('.tab').forEach((s) => s.classList.toggle('active', s.id === `tab-${name}`));
  document.querySelectorAll('#tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  window.scrollTo(0, 0);
  if (name === 'history') { await flush(); renderHistory(); }
  if (name === 'backup') { await flush(); renderBackup(); }
}
$('#tabbar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (b) showTab(b.dataset.tab);
});

// ---------- 이번 달: 달 이동 ----------
async function openMonth(newYm) {
  await flush();
  ym = newYm;
  month = (await Store.getMonth(ym)) || { kids: [] };
  if (!kidNames().includes(kidName)) kidName = kidNames()[0] ?? null;
  renderMonth();
}
$('#prev').addEventListener('click', () => openMonth(shiftYm(ym, -1)));
$('#next').addEventListener('click', () => openMonth(shiftYm(ym, 1)));

// ---------- 이번 달: 그리기 ----------
function sums(rows) {
  const live = rows.filter((r) => r.status !== '쉼');
  const total = live.reduce((s, r) => s + n(r.amount), 0);
  const unpaid = live.filter((r) => r.status === '미결제').reduce((s, r) => s + n(r.amount), 0);
  return { total, unpaid, paid: total - unpaid };
}
const prevMonth = () => months.filter((m) => m < ym).pop() ?? null;

function renderMonth() {
  $('#month-title').textContent = ymLabel(ym);
  $('#kids').innerHTML = kidNames().map((name) =>
    `<button class="kid${name === kidName ? ' active' : ''}" data-kid="${esc(name)}">${esc(name)}</button>`).join('');

  const hasKid = kidName !== null;
  const rows = hasKid ? kid().rows : [];
  const p = prevMonth();

  if (hasKid) {
    const { total, unpaid } = sums(rows);
    $('#totals').innerHTML = rows.length
      ? `합계 <b>${won(total)}</b>${unpaid ? ` · 미결제 <b class="warn">${won(unpaid)}</b>` : ' · <span class="ok">모두 결제 ✓</span>'}`
      : '';
  } else $('#totals').innerHTML = '';

  // 비어 있을 때 안내
  const empty = $('#empty');
  if (!hasKid) {
    empty.innerHTML = `처음 오셨나요?<br>
      <button class="primary wide" data-act="first-kid">+ 아이 이름 추가</button>
      <span class="or">또는 백업 파일이 있으면</span>
      <button class="wide" data-act="first-import">백업 파일 불러오기</button>`;
  } else if (!rows.length) {
    empty.innerHTML = `${esc(ymLabel(ym))} <b>${esc(kidName)}</b> 기록이 없습니다.` +
      (p ? `<button class="primary wide" data-act="load-prev">${esc(ymLabel(p))} 내용 불러오기</button>` : '') +
      `<span class="or">${p ? '또는 아래' : '아래'} <b>[+ 학원 추가]</b>로 시작하세요.</span>`;
  }
  empty.hidden = hasKid && rows.length > 0;

  $('#cards').innerHTML = rows.map(cardHtml).join('');
  $('#add-row').hidden = !hasKid;
  $('#memo-box').hidden = !hasKid;
  if (hasKid) {
    const memo = String(kid().memo || '').trim();
    $('#memo-view').innerHTML = memo ? esc(memo).replace(/\n/g, '<br>') : '<span class="muted">눌러서 메모 쓰기</span>';
  }
  const lp = $('#load-prev');
  lp.hidden = !(hasKid && rows.length && p);
  if (p) lp.textContent = `${ymLabel(p)} 내용으로 다시 채우기`;
  renderRemind();
}

function cardHtml(r, i) {
  let chip;
  if (r.status === '완료') chip = `<button class="chip done" data-act="toggle">✓ 완료${r.payDate ? ` ${esc(shortDate(r.payDate))}` : ''}</button>`;
  else if (r.status === '쉼') chip = '<button class="chip rest" data-act="edit">쉼</button>';
  else chip = '<button class="chip unpaid" data-act="toggle">미결제</button>';
  const title = r.subject || r.academy ? `${esc(r.subject)}${r.subject && r.academy ? ' · ' : ''}<small>${esc(r.academy)}</small>` : '<span class="muted">(이름 없음)</span>';
  const cnt = r.count
    ? `<div class="c-cnt"><span>남은 <b>${remainOf(r)}</b>회</span><small>이월 ${n(r.carry)} + ${n(r.charge)} − ${n(r.used)}</small>
       <button class="chip plus" data-act="plus1" aria-label="수업 1회 차감">−1회</button></div>`
    : '';
  return `<div class="card st-${esc(r.status)}" data-i="${i}">
    <div class="c-top" data-act="edit">
      <div class="c-title">${title}</div>
      <div class="c-amt">${r.status === '쉼' ? '<span class="muted">이번 달 쉼</span>' : `${won(r.amount)}${r.method ? ` · ${esc(r.method)}` : ''}`}</div>
      ${r.memo ? `<div class="c-memo">${esc(r.memo)}</div>` : ''}
    </div>
    <div class="c-side">${chip}</div>
    ${cnt}
  </div>`;
}

// ---------- 이번 달: 누르기 ----------
$('#kids').addEventListener('click', (e) => {
  const b = e.target.closest('[data-kid]');
  if (b) { kidName = b.dataset.kid; renderMonth(); }
});

$('#cards').addEventListener('click', (e) => {
  const a = e.target.closest('[data-act]');
  const card = e.target.closest('.card');
  if (!a || !card) return;
  const i = Number(card.dataset.i);
  const r = kid().rows[i];
  const before = { ...r };
  const undo = () => { Object.assign(r, before); renderMonth(); changed(); };
  if (a.dataset.act === 'edit') return openEditor(i);
  if (a.dataset.act === 'toggle') {
    if (r.status === '완료') {
      r.status = '미결제';
      r.payDate = '';
      toast(`${r.subject || r.academy} 미결제로 바꿨습니다`, undo);
    } else {
      r.status = '완료';
      if (!r.payDate) r.payDate = todayStr(); // 완료로 바꾸면 결제일을 오늘로
      toast(`${r.subject || r.academy} 결제 완료`, undo);
    }
  }
  if (a.dataset.act === 'plus1') {
    r.used = n(r.used) + 1;
    toast(`${r.subject || r.academy} 1회 차감 → 남은 ${remainOf(r)}회`, undo);
  }
  renderMonth();
  changed();
});

$('#add-row').addEventListener('click', () => {
  kid().rows.push(blankRow());
  renderMonth();
  openEditor(kid().rows.length - 1, true);
});

$('#empty').addEventListener('click', (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'first-kid') addKid();
  if (act === 'first-import') $('#import-file').click();
  if (act === 'load-prev') loadPrev();
});
$('#load-prev').addEventListener('click', loadPrev);

// 지난달 불러오기: 결제일·상태는 비우고, 횟수는 남은 횟수를 이월한다
async function loadPrev() {
  const p = prevMonth();
  if (!p) return;
  if (monthHasData() && !(await ask(`${ymLabel(ym)}에 이미 입력한 내용이 있습니다.\n모두 지우고 ${ymLabel(p)} 내용으로 바꿀까요?`, { ok: '바꾸기', danger: true }))) return;
  const prev = (await Store.getMonth(p)) || { kids: [] };
  month.kids = prev.kids.map((k) => ({
    name: k.name,
    memo: '',
    rows: k.rows.map((r) => ({
      ...r,
      payDate: '',
      status: '미결제', // 지난달 "쉼"이었던 것도 이번 달은 다시 미결제로
      carry: r.count ? remainOf(r) : 0, // 지난달 남은 횟수가 이월된다
      charge: 0,
      used: 0,
    })),
  }));
  if (!kidNames().includes(kidName)) kidName = kidNames()[0] ?? null;
  renderMonth();
  changed();
  toast(`${ymLabel(p)} 내용을 불러왔습니다`);
}

// ---------- 학원 수정 창 ----------
function openEditor(i, isNew = false) {
  const rows = kid().rows;
  const r = rows[i];
  const el = $('#sheet');
  const seg = (field, list, value) => `<div class="seg" data-seg="${field}">${list.map((x) =>
    `<button type="button" data-v="${esc(x)}" class="${x === value ? 'on' : ''}">${esc(x)}</button>`).join('')}</div>`;
  const methods = r.method && !METHODS.includes(r.method) ? [...METHODS, r.method] : METHODS;
  el.innerHTML = `<div class="sheet-head"><b>${isNew ? '학원 추가' : '학원 수정'}</b><button class="link" data-act="close">완료</button></div>
    <div class="form">
      <label>과목<input data-f="subject" value="${esc(r.subject)}" placeholder="예: 피아노"></label>
      <label>학원<input data-f="academy" value="${esc(r.academy)}" placeholder="예: ○○음악학원"></label>
      <label>금액<input data-f="amount" inputmode="numeric" value="${r.amount ? n(r.amount).toLocaleString('ko-KR') : ''}" placeholder="0"></label>
      <div class="lbl">결제 수단${seg('method', methods, r.method)}</div>
      <div class="lbl">상태${seg('status', STATES, r.status)}</div>
      <label>결제일<span class="row"><input data-f="payDate" type="date" value="${esc(r.payDate)}"><button type="button" class="mini" data-act="today">오늘</button></span></label>
      <div class="lbl">횟수 관리
        <span class="row"><button type="button" class="mini ${r.count ? 'on' : ''}" data-act="count">${r.count ? '켜짐' : '꺼짐 (누르면 켜기)'}</button></span>
        <div class="cnt" ${r.count ? '' : 'hidden'}>
          <label>이월<input data-f="carry" type="number" inputmode="numeric" value="${n(r.carry)}"></label>
          <label>+ 결제<input data-f="charge" type="number" inputmode="numeric" min="0" value="${n(r.charge)}"></label>
          <label>− 수업<input data-f="used" type="number" inputmode="numeric" min="0" value="${n(r.used)}"></label>
          <b class="remain">= 남은 ${remainOf(r)}회</b>
        </div>
      </div>
      <label>메모<input data-f="memo" value="${esc(r.memo)}"></label>
      <button type="button" class="danger-link" data-act="delete">이 학원 삭제</button>
    </div>`;

  let touched = isNew;
  const update = () => { touched = true; renderMonth(); changed(); };
  el.oninput = (e) => {
    const f = e.target.dataset.f;
    if (!f) return;
    const v = e.target.value;
    if (f === 'amount') {
      r.amount = Number(v.replace(/[^\d]/g, '')) || 0;
      e.target.value = r.amount ? r.amount.toLocaleString('ko-KR') : '';
    } else if (f === 'carry' || f === 'charge' || f === 'used') {
      r[f] = Number(v) || 0;
      el.querySelector('.remain').textContent = `= 남은 ${remainOf(r)}회`;
    } else r[f] = v;
    update();
  };
  el.onclick = async (e) => {
    const sb = e.target.closest('.seg button');
    if (sb) {
      const field = sb.closest('.seg').dataset.seg;
      r[field] = field === 'method' && r.method === sb.dataset.v ? '' : sb.dataset.v; // 수단은 다시 누르면 해제
      if (field === 'status' && r.status === '완료' && !r.payDate) {
        r.payDate = todayStr();
        el.querySelector('[data-f="payDate"]').value = r.payDate;
      }
      sb.closest('.seg').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.v === r[field]));
      return update();
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'close') closeLayer();
    if (act === 'today') {
      r.payDate = todayStr();
      el.querySelector('[data-f="payDate"]').value = r.payDate;
      update();
    }
    if (act === 'count') {
      if (r.count) {
        if (!(await ask('횟수 관리를 끌까요?\n(이월·결제·수업 숫자가 지워집니다)', { ok: '끄기' }))) return;
        Object.assign(r, { count: false, carry: 0, charge: 0, used: 0 });
      } else Object.assign(r, { count: true, carry: 0, charge: 0, used: 0 });
      const b = el.querySelector('[data-act="count"]');
      b.textContent = r.count ? '켜짐' : '꺼짐 (누르면 켜기)';
      b.classList.toggle('on', r.count);
      el.querySelector('.cnt').hidden = !r.count;
      el.querySelectorAll('.cnt input').forEach((x) => (x.value = 0));
      el.querySelector('.remain').textContent = `= 남은 ${remainOf(r)}회`;
      update();
    }
    if (act === 'delete') {
      const name = [r.subject, r.academy].filter(Boolean).join(' · ');
      if (name && !(await ask(`[${name}]을(를) 이번 달에서 삭제할까요?`, { ok: '삭제', danger: true }))) return;
      r.deleted = true;
      closeLayer();
    }
  };
  // 창을 닫을 때: 삭제했거나 아무것도 안 쓴 줄은 없앤다
  openLayer(el, () => {
    el.oninput = el.onclick = null;
    const idx = rows.indexOf(r);
    if (idx >= 0 && (r.deleted || isBlank(r))) {
      rows.splice(idx, 1);
      if (r.deleted) toast('삭제했습니다', () => { delete r.deleted; rows.splice(idx, 0, r); renderMonth(); changed(); });
      touched = true;
    }
    renderMonth();
    if (touched) changed();
  });
  if (isNew) setTimeout(() => el.querySelector('[data-f="subject"]').focus(), 50);
}

// ---------- 이달 메모 ----------
$('#memo-box').addEventListener('click', () => {
  const k = kid();
  const el = $('#sheet');
  el.innerHTML = `<div class="sheet-head"><b>${esc(kidName)} · ${esc(ymLabel(ym))} 메모</b><button class="link" data-act="close">완료</button></div>
    <textarea class="memo-input" rows="6" placeholder="예: 겨울방학 특강 신청 12/20까지">${esc(k.memo)}</textarea>`;
  el.oninput = (e) => { k.memo = e.target.value; changed(); };
  el.onclick = (e) => { if (e.target.closest('[data-act="close"]')) closeLayer(); };
  openLayer(el, () => { el.oninput = el.onclick = null; renderMonth(); });
  setTimeout(() => el.querySelector('textarea').focus(), 50);
});

// ---------- 월별 기록 ----------
async function renderHistory() {
  const all = (await Store.allMonths()).reverse(); // 최근 달이 위로
  if (!all.length) {
    $('#history').innerHTML = '<div class="empty-box">아직 기록이 없습니다.</div>';
    return;
  }
  $('#history').innerHTML = all.map(([m, data]) => {
    const kids = data.kids.filter((k) => k.rows.length);
    const order = [...children, ...kids.map((k) => k.name).filter((x) => !children.includes(x))];
    kids.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
    const lines = kids.map((k) => {
      const { total, unpaid } = sums(k.rows);
      return `<div class="h-kid"><span>${esc(k.name)}</span><span>${won(total)}</span>
        ${unpaid ? `<span class="warn">미결제 ${won(unpaid)}</span>` : '<span class="ok">완료 ✓</span>'}</div>`;
    }).join('');
    const sum = kids.reduce((s, k) => s + sums(k.rows).total, 0);
    const anyUnpaid = kids.some((k) => sums(k.rows).unpaid);
    return `<button class="h-month${anyUnpaid ? ' has-unpaid' : ''}${m === ym ? ' current' : ''}" data-ym="${m}">
      <div class="h-head"><b>${esc(ymLabel(m))}</b><span>전체 ${won(sum)}</span></div>${lines || '<div class="muted">메모만 있음</div>'}</button>`;
  }).join('');
}
$('#history').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-ym]');
  if (!b) return;
  await openMonth(b.dataset.ym);
  showTab('month');
});

// ---------- 백업 ----------
async function needsBackup() {
  if (!months.length) return false;
  const [changedSince, last] = await Promise.all([Store.getMeta('changedSinceBackup'), Store.getMeta('lastBackupAt')]);
  if (!changedSince) return false;
  return !last || daysSince(last) >= REMIND_DAYS;
}
async function refreshBackupDot() {
  $('#backup-dot').hidden = !(await needsBackup());
}
async function renderRemind() {
  // 이번 달 화면 위쪽 알림은 탭 점과 같은 조건
  const need = await needsBackup();
  $('#backup-dot').hidden = !need;
  let bar = $('#remind');
  if (!need) { if (bar) bar.remove(); return; }
  if (!bar) {
    bar = document.createElement('button');
    bar.id = 'remind';
    bar.onclick = () => showTab('backup');
    $('#tab-month main').prepend(bar);
  }
  const last = await Store.getMeta('lastBackupAt');
  bar.textContent = last ? `💾 백업한 지 ${daysSince(last)}일 지났어요. 눌러서 백업하기` : '💾 아직 백업 파일이 없어요. 눌러서 백업하기';
}

async function renderBackup() {
  const [last, fileName, changedSince, handle] = await Promise.all([
    Store.getMeta('lastBackupAt'), Store.getMeta('backupFileName'), Store.getMeta('changedSinceBackup'), Store.getMeta('backupHandle'),
  ]);
  $('#backup-info').innerHTML = `
    <div class="kv"><span>지금 기록</span><b>${months.length}개월</b></div>
    <div class="kv"><span>마지막 백업</span><b>${last ? `${dateLabel(last)} (${daysSince(last) === 0 ? '오늘' : `${daysSince(last)}일 전`})` : '없음'}</b></div>
    ${fileName ? `<div class="kv"><span>백업 파일</span><b>${esc(fileName)}</b></div>` : ''}
    ${last && changedSince ? '<div class="note warn">마지막 백업 뒤에 고친 내용이 있습니다.</div>' : ''}
    ${last && !changedSince ? '<div class="note ok">백업 파일이 최신입니다.</div>' : ''}`;
  $('#export-new').hidden = !handle;
  $('#kid-list').innerHTML = children.length
    ? children.map((c) => `<div class="kid-row"><span>${esc(c)}</span>
        <button class="mini" data-act="rename" data-name="${esc(c)}">이름 바꾸기</button>
        <button class="mini ghost" data-act="remove" data-name="${esc(c)}">목록에서 빼기</button></div>`).join('')
    : '<div class="muted">아직 아이가 없습니다.</div>';
  const persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null;
  $('#storage-info').textContent = persisted === true
    ? '이 휴대폰에 영구 저장 중 (저장공간이 부족해도 크롬이 지우지 않음)'
    : '이 휴대폰에 저장 중 · 홈 화면에 설치하면 더 안전하게 보관됩니다';
  refreshBackupDot();
}

async function writeFile(handle, text) {
  const w = await handle.createWritable();
  await w.write(text);
  await w.close();
}
async function doExport(forceNew = false) {
  await flush();
  const { text, monthCount } = await Store.buildBackup();
  if (!monthCount) return toast('저장할 기록이 없습니다. 기록이 사라졌다면 먼저 [불러오기]를 하세요.');
  const [prevCount, savedHandle] = await Promise.all([Store.getMeta('lastBackupMonths'), Store.getMeta('backupHandle')]);
  const handle = forceNew ? null : savedHandle;
  let msg = handle
    ? `${monthCount}개월 기록을 백업 파일(${handle.name})에 덮어씁니다.`
    : `${monthCount}개월 기록을 백업 파일로 저장합니다.\n다음 화면에서 저장할 폴더를 고르세요.`;
  let danger = false;
  if (prevCount && monthCount < prevCount) {
    msg = `⚠ 지난 백업에는 ${prevCount}개월이 있었는데 지금은 ${monthCount}개월뿐입니다.\n` +
      '기록이 사라진 상태라면 [취소]를 누르고 먼저 [불러오기]를 하세요.\n\n그래도 덮어쓸까요?';
    danger = true;
  }
  if (!(await ask(msg, { ok: handle ? '덮어쓰기' : '저장', danger }))) return;

  let savedName = null;
  if (window.showSaveFilePicker) {
    // 1) 전에 저장한 파일에 덮어쓰기
    if (handle) {
      try {
        let perm = await handle.queryPermission({ mode: 'readwrite' });
        if (perm !== 'granted') perm = await handle.requestPermission({ mode: 'readwrite' });
        if (perm === 'granted') { await writeFile(handle, text); savedName = handle.name; }
      } catch (e) { /* 파일을 옮겼거나 지웠으면 새로 고르게 한다 */ }
    }
    // 2) 새로 저장할 곳 고르기
    if (!savedName) {
      try {
        const h = await window.showSaveFilePicker({
          suggestedName: BACKUP_NAME,
          types: [{ description: '학원비 백업 (md)', accept: { 'text/markdown': ['.md'] } }],
        });
        await writeFile(h, text);
        savedName = h.name;
        await Store.setMeta('backupHandle', h).catch(() => {});
      } catch (e) {
        if (e.name === 'AbortError') return toast('저장을 취소했습니다');
        /* 이 기능이 안 되면 아래 다운로드로 */
      }
    }
  }
  // 3) 마지막 방법: 다운로드 폴더에 저장 (같은 이름이 있으면 (1)이 붙음)
  if (!savedName) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
    a.download = BACKUP_NAME;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    savedName = `${BACKUP_NAME} (다운로드 폴더)`;
  }
  await Promise.all([
    Store.setMeta('lastBackupAt', Date.now()),
    Store.setMeta('lastBackupMonths', monthCount),
    Store.setMeta('backupFileName', savedName),
    Store.setMeta('changedSinceBackup', false),
  ]);
  toast(`백업 저장 완료 (${monthCount}개월)`);
  renderBackup();
  renderRemind();
}
$('#export').addEventListener('click', () => doExport(false));
$('#export-new').addEventListener('click', () => doExport(true));

$('#import').addEventListener('click', () => $('#import-file').click());
$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let backup;
  try {
    backup = Store.parseBackup(await file.text());
  } catch (err) {
    return ask(err.message, { ok: '확인', cancel: '닫기' });
  }
  await flush();
  const msg = `백업 파일: ${backup.monthCount}개월, 아이 ${backup.children.length}명` +
    (backup.savedAt ? `\n(${backup.savedAt}에 저장한 파일)` : '') +
    (months.length ? `\n\n지금 앱에 있는 ${months.length}개월 기록을 모두 지우고 백업 내용으로 바꿀까요?` : '\n\n이 내용을 불러올까요?');
  if (!(await ask(msg, { ok: '불러오기', danger: months.length > 0 }))) return;
  await Store.replaceAll(backup);
  await Store.setMeta('lastBackupMonths', backup.monthCount);
  children = await Store.getChildren();
  months = await Store.listMonths();
  kidName = null;
  await openMonth(thisMonth());
  toast(`${backup.monthCount}개월 기록을 불러왔습니다`);
  if (tab === 'backup') renderBackup();
});

// ---------- 아이 관리 ----------
async function addKid() {
  const input = await ask('아이 이름', { ok: '추가', input: '' });
  const name = (input || '').trim();
  if (!name) return;
  if (kidNames().includes(name)) return toast('이미 있는 이름입니다');
  children.push(name);
  await Store.setChildren(children);
  kidName = name;
  renderMonth();
  if (tab === 'backup') renderBackup();
}
$('#add-kid').addEventListener('click', addKid);
$('#kid-list').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const old = b.dataset.name;
  if (b.dataset.act === 'rename') {
    const input = await ask(`새 이름을 입력하세요.\n지난 달 기록의 이름도 모두 바뀝니다.`, { ok: '바꾸기', input: old });
    const name = (input || '').trim();
    if (!name || name === old) return;
    if (kidNames().includes(name) || children.includes(name)) return toast('이미 있는 이름입니다');
    await flush();
    await Store.renameChild(old, name);
    children = await Store.getChildren();
    if (kidName === old) kidName = name;
    month = (await Store.getMonth(ym)) || { kids: [] };
  }
  if (b.dataset.act === 'remove') {
    if (!(await ask(`${old}을(를) 아이 목록에서 뺄까요?\n(저장된 지난 기록은 그대로 남습니다)`, { ok: '빼기', danger: true }))) return;
    children = children.filter((x) => x !== old);
    await Store.setChildren(children);
    if (kidName === old) kidName = null;
  }
  if (!kidNames().includes(kidName)) kidName = kidNames()[0] ?? null;
  renderMonth();
  renderBackup();
});

// ---------- 시작 ----------
(async () => {
  try {
    [children, months] = await Promise.all([Store.getChildren(), Store.listMonths()]);
    await openMonth(thisMonth());
    Store.askPersist().catch(() => {});
  } catch (e) {
    document.querySelector('#tab-month main').innerHTML =
      `<div class="empty-box">기록을 불러오지 못했습니다: ${esc(e.message)}<br>크롬을 최신으로 업데이트한 뒤 다시 열어 주세요.</div>`;
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
