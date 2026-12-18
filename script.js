'use strict';

// 구글 시트 채점 프로그램의 웹 앱 주소. 비어 있으면 예시 모드로 움직입니다.
const SERVER_URL = 'https://script.google.com/macros/s/AKfycbz8m2R_8-KQTXMpPdW1PHBTMMMABJBdROtc6Lq9hTFsTI0V-18SnoerYFTq1b3QMWmfUA/exec';
const TIMEOUT_MS = 30000;
const CIRCLED = ['', '①', '②', '③', '④', '⑤'];

const state = { cred: null, view: null, screen: 'login', exam: null, answers: [], message: '', session: 0 };

/* ---------- 서버와 통신 ---------- */

async function sendRequest(payload) {
  if (!SERVER_URL) return demoServer(payload);
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(SERVER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      signal: stop.signal,
    });
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- 화면을 만드는 도구 ---------- */

// 문자열은 모두 글자로만 넣습니다(HTML로 해석하지 않음).
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (value === true) el.setAttribute(key, '');
    else if (value !== false && value != null) el.setAttribute(key, value);
  }
  el.append(...children.flat().filter(c => c != null && c !== false));
  return el;
}

// 해설의 수식: $...$ 안의 TeX만 KaTeX로 그리고, 나머지는 글자로만 넣습니다(HTML로 해석하지 않음).
function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderMath(text) {
  return String(text).split(/(\$[^$]+\$)/).map(part => {
    const isMath = part.length > 2 && part.startsWith('$') && part.endsWith('$');
    if (!isMath) return escapeHtml(part).replace(/\n/g, '<br>');
    const tex = part.slice(1, -1);
    if (!window.katex) return escapeHtml(tex);
    return katex.renderToString(tex, { throwOnError: false, trust: false, output: 'html' });
  }).join('');
}

function normalizeShort(text) {
  const t = String(text).replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).trim();
  if (t === '') return { ok: true, value: '' };
  if (!/^\d{1,9}$/.test(t)) return { ok: false, reason: '0 이상의 정수만 입력하세요. 단위나 기호는 쓰지 않습니다.' };
  return { ok: true, value: String(Number(t)) };
}

function showAnswer(type, value) {
  if (!value) return '미응답';
  return type === 'choice' ? CIRCLED[Number(value)] : value;
}

function formatTime(ms) {
  return new Date(ms).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

const examName = exam => exam + '차';
const currentExam = () => state.view.exams.find(e => e.exam === state.exam);

/* ---------- 입력하던 답 임시 저장 (이 탭에만) ---------- */

const draftKey = exam => 'draft:' + state.cred.id + ':' + exam;

function saveDraft() {
  try { sessionStorage.setItem(draftKey(state.exam), JSON.stringify(state.answers)); } catch (e) { /* 저장이 막힌 기기 */ }
}

function loadDraft(exam, count) {
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(draftKey(exam))); } catch (e) { /* 없는 것으로 처리 */ }
  return Array.isArray(saved) && saved.length === count ? saved.map(String) : Array(count).fill('');
}

function clearDrafts(keep) {
  try {
    Object.keys(sessionStorage)
      .filter(k => k.startsWith('draft:') && !(keep && k.startsWith('draft:' + keep + ':')))
      .forEach(k => sessionStorage.removeItem(k));
  } catch (e) { /* 저장이 막힌 기기 */ }
}

/* ---------- 흐름 ---------- */

function go(screen, message) {
  state.screen = screen;
  state.message = message || '';
  render();
  window.scrollTo(0, 0);
}

function logout() {
  clearDrafts();
  Object.assign(state, { cred: null, view: null, exam: null, answers: [], session: state.session + 1 });
  go('login');
}

// 요청하는 동안 로그아웃했다면 늦게 온 응답을 버립니다.
async function ask(payload) {
  const session = state.session;
  let res;
  try { res = await window.sendRequest(payload); } catch (e) { res = { ok: false, code: 'NETWORK' }; }
  if (session !== state.session) return null;
  return res && typeof res === 'object' ? res : { ok: false, code: 'NETWORK' };
}

async function login(cred) {
  const res = await ask({ action: 'login', ...cred });
  if (!res) return;
  if (!res.ok) return res.message || '연결하지 못했습니다. 인터넷을 확인하고 다시 눌러 주세요.';
  clearDrafts(cred.id);
  state.cred = cred;
  state.view = res.view;
  go('home');
}

async function refresh() {
  const res = await ask({ action: 'login', ...state.cred });
  if (!res) return;
  if (!res.ok) return go('home', res.message || '연결하지 못했습니다. 잠시 뒤 다시 눌러 주세요.');
  state.view = res.view;
  go('home');
}

function openExam(exam) {
  state.exam = exam;
  state.answers = loadDraft(exam, currentExam().form.length);
  go('input');
}

async function submit() {
  go('sending', '제출 중입니다. 화면을 닫지 마세요.');
  const res = await ask({ action: 'submit', ...state.cred, exam: state.exam, answers: state.answers });
  if (!res) return;
  if (res.ok) return finish(res.view);
  if (res.code === 'NETWORK' || res.code === 'BUSY') return checkReceived();
  // 제출 중에 마감되었으면 [다시 제출하기]를 보이지 않습니다.
  if (res.code === 'CLOSED') currentExam().status = '마감';
  go('failed', res.message);
}

async function checkReceived() {
  go('sending', '연결이 끊겨 접수됐는지 확인하고 있습니다.');
  const res = await ask({ action: 'login', ...state.cred });
  if (!res) return;
  if (!res.ok) return go('unknown');
  state.view = res.view;
  if (currentExam().submitted) return finish(res.view);
  go('failed', currentExam().status === '제출 받기'
    ? '아직 접수되지 않았습니다. 입력한 답은 그대로 있으니 다시 제출해 주세요.'
    : '지금은 제출할 수 없습니다. 이 화면을 선생님께 보여 주세요.');
}

function finish(view) {
  state.view = view;
  try { sessionStorage.removeItem(draftKey(state.exam)); } catch (e) { /* 저장이 막힌 기기 */ }
  state.answers = [];
  go('done');
}

/* ---------- 화면 ---------- */

const screens = {
  login() {
    const notice = h('p', { class: 'notice', role: 'alert' });
    const id = h('input', { name: 'id', inputmode: 'numeric', autocomplete: 'off', required: true, placeholder: '예: 20101' });
    const name = h('input', { name: 'name', autocomplete: 'off', required: true });
    const pw = h('input', { name: 'pw', type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: 4, required: true });
    const button = h('button', { class: 'btn main' }, '로그인');
    const form = h('form', {
      class: 'card',
      onsubmit: async event => {
        event.preventDefault();
        button.disabled = true;
        button.textContent = '확인하는 중';
        notice.textContent = '';
        const problem = await login({ id: id.value.trim(), name: name.value.trim(), pw: pw.value.trim() });
        if (!problem) return;
        notice.textContent = problem;
        button.disabled = false;
        button.textContent = '로그인';
      },
    },
      h('label', { class: 'field' }, '학번', id),
      h('label', { class: 'field' }, '이름', name),
      h('label', { class: 'field' }, '비밀번호 (숫자 4자리)', pw),
      notice, button);
    return [h('div', {}, h('h1', {}, '고1 모의고사 체험'), h('p', { class: 'sub' }, '종이에 푼 답을 입력하고, 공개된 뒤 결과를 확인합니다.')), form,
      h('button', { class: 'qr-link', type: 'button', onclick: () => go('qr') }, '접속 QR 코드 크게 보기')];
  },

  // 교실 화면에 띄워 학생들이 휴대폰 카메라로 접속하게 합니다.
  qr() {
    const url = location.href.split(/[?#]/)[0];
    return [h('div', { class: 'qr-full' },
      h('h2', {}, '휴대폰 카메라로 찍으세요'),
      qrSvg(url),
      h('p', { class: 'url' }, url.replace(/^https?:\/\//, '').replace(/\/(index\.html)?$/, '')),
      h('button', { class: 'btn', onclick: () => go('login') }, '닫기'))];
  },

  home() {
    return [
      state.message && h('p', { class: 'notice', role: 'alert' }, state.message),
      state.view.exams.map(examCard),
      overallCard(state.view.overall),
      h('button', { class: 'btn small', onclick: event => { event.target.disabled = true; refresh(); } }, '새로고침'),
    ];
  },

  input() {
    const form = currentExam().form;
    const count = h('span', { class: 'sub' });
    const updateCount = () => { count.textContent = '입력 ' + state.answers.filter(a => a !== '').length + ' / ' + form.length; };
    const rows = form.map((q, i) => questionRow(q, i, updateCount));
    const notice = h('p', { class: 'notice', role: 'alert' }, state.message);
    updateCount();
    return [
      h('div', {}, h('h1', {}, examName(state.exam) + ' 답 입력'),
        h('p', { class: 'sub' }, '시험지에 적힌 ' + examName(state.exam) + ' 표시와 문제 번호를 확인하며 입력하세요.')),
      h('div', { class: 'omr' }, rows.map(r => r.el)),
      notice,
      h('div', { class: 'sendbar' }, count, h('button', {
        class: 'btn main',
        onclick: () => {
          const bad = rows.filter(r => !r.check())[0];
          if (bad) { notice.textContent = '잘못 입력한 칸이 있습니다.'; bad.focus(); return; }
          if (state.answers.every(a => a === '')) { notice.textContent = '답을 하나 이상 입력하세요.'; return; }
          go('confirm');
        },
      }, '제출 전 확인')),
      h('button', { class: 'btn small', onclick: () => go('home') }, '시험 목록으로'),
    ];
  },

  confirm() {
    const form = currentExam().form;
    const blanks = form.filter((q, i) => state.answers[i] === '').map(q => q.no);
    return [
      h('h1', {}, examName(state.exam) + ' 답안 확인'),
      blanks.length > 0 && h('p', { class: 'notice' }, '답을 입력하지 않은 문항: ' + blanks.join(', ') + '번'),
      h('div', { class: 'card' }, answerList(form)),
      h('p', {}, h('b', {}, '제출 후에는 고칠 수 없습니다.'), ' 종이에 적은 답과 같은지 확인하세요.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => go('input') }, '고치기'),
        h('button', { class: 'btn main', onclick: submit }, '제출하기')),
    ];
  },

  sending() {
    return [h('div', { class: 'card' }, h('h1', {}, examName(state.exam) + ' 시험'), h('p', { role: 'status' }, state.message))];
  },

  failed() {
    const exam = currentExam();
    const canRetry = exam.status === '제출 받기' && !exam.submitted;
    return [
      h('h1', {}, '제출되지 않았습니다'),
      h('p', { class: 'notice', role: 'alert' }, state.message),
      h('div', { class: 'card' }, h('h2', {}, examName(state.exam) + '에 입력한 답'), exam.form ? answerList(exam.form) : answerList(state.answers.map((a, i) => ({ no: i + 1 })))),
      canRetry && h('button', { class: 'btn main', onclick: submit }, '다시 제출하기'),
      h('button', { class: 'btn', onclick: refresh }, '시험 목록으로'),
    ];
  },

  unknown() {
    return [
      h('h1', {}, '접수됐는지 아직 모릅니다'),
      h('p', { class: 'notice', role: 'alert' }, '인터넷 연결을 확인한 뒤 [다시 확인]을 누르세요. 계속 안 되면 이 화면을 선생님께 보여 주세요.'),
      h('div', { class: 'card' }, h('h2', {}, examName(state.exam) + '에 입력한 답'), answerList(currentExam().form || state.answers.map((a, i) => ({ no: i + 1 })))),
      h('button', { class: 'btn main', onclick: checkReceived }, '다시 확인'),
    ];
  },

  done() {
    const exam = currentExam();
    return [h('div', { class: 'card' },
      h('h1', {}, '제출 완료'),
      h('p', { class: 'notice good', role: 'status' }, examName(exam.exam) + ' 시험 답안이 접수되었습니다.'),
      h('p', {}, '접수 시각: ' + formatTime(exam.submittedAt)),
      h('p', {}, '응답한 문항: ' + exam.answeredCount + '개'),
      h('p', { class: 'sub' }, '점수와 해설은 모든 반의 시험이 끝난 뒤 볼 수 있습니다.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => go('home') }, '시험 목록'),
        h('button', { class: 'btn main', onclick: logout }, '로그아웃')))];
  },

  result() {
    const result = currentExam().result;
    return [
      h('div', { class: 'card' },
        h('h1', {}, examName(state.exam) + ' 시험 결과'),
        h('p', { class: 'score' }, result.score + '점', h('small', {}, ' / ' + result.max + '점')),
        expectedCard(state.exam, result.score),
        h('ul', { class: 'list' }, result.items.map(i =>
          h('li', { class: markClass(i.mark) }, h('small', {}, i.no + '번'), h('b', {}, i.mark))))),
      overallCard(state.view.overall),
      h('h2', {}, '문항별 해설'),
      result.items.map(explainBox),
      h('button', { class: 'btn', onclick: () => go('home') }, '시험 목록으로'),
    ];
  },
};

const markClass = mark => ({ 정답: 'right', 오답: 'wrong', 미응답: 'blank' })[mark];

function examCard(exam) {
  const open = exam.status === '제출 받기', published = exam.status === '공개';
  let text = '아직 시작하지 않았습니다.', action = null;
  if (open && exam.submitted) text = '제출 완료';
  else if (open) {
    text = '종이에 푼 답을 입력하세요.';
    action = h('button', { class: 'btn main', onclick: () => openExam(exam.exam) }, examName(exam.exam) + ' 답 입력하기');
  } else if (exam.status === '마감') text = exam.submitted ? '제출 완료, 결과를 기다려 주세요.' : '지금은 제출할 수 없습니다.';
  else if (published && exam.result) {
    text = '결과가 공개되었습니다.';
    action = h('button', { class: 'btn main', onclick: () => { state.exam = exam.exam; go('result'); } }, examName(exam.exam) + ' 결과 보기');
  } else if (published) text = '제출 기록이 없습니다.';
  return h('section', { class: 'card' },
    h('div', { class: 'head' }, h('h2', {}, examName(exam.exam) + ' 시험'),
      h('span', { class: 'state' + (open ? ' open' : published ? ' public' : '') }, exam.status)),
    h('p', {}, text),
    exam.submitted && !published && exam.status !== '준비 중' &&
      h('p', { class: 'sub' }, formatTime(exam.submittedAt) + ' 접수 · ' + exam.answeredCount + '문항 응답'),
    action);
}

function overallCard(overall) {
  if (!overall) return null;
  if (overall.missing) return h('section', { class: 'card' }, h('h2', {}, '1·2차 합산'), h('p', {}, '두 시험을 모두 봐야 등수가 나옵니다.'));
  return h('section', { class: 'card' },
    h('h2', {}, '1·2차 합산'),
    h('div', { class: 'rankline' },
      h('p', { class: 'score' }, overall.rank + '등', h('small', {}, ' / ' + overall.n + '명')),
      h('p', { class: 'pct' }, '상위 ' + topPercent(overall.rank, overall.n) + '%')),
    h('p', {}, '합계 ' + overall.total + '점 / ' + overall.max + '점'),
    overall.level5 == null
      ? h('p', { class: 'sub' }, '인원이 적어 등급은 표시하지 않습니다.')
      : [levelScale('5등급제', CUTS5, overall), levelScale('9등급제', CUTS9, overall)],
    h('p', { class: 'sub' }, '두 시험의 원점수를 더한 값이며 만점이 서로 다릅니다. 교내 체험용 등급으로, 전국 등급이 아닙니다.'));
}

// 실제 고1 3월 시험 기준 예상 등급컷(이 점수 이상이면 그 등급, 1~8등급). 계산 근거: docs/superpowers/plans/2026-12-17-expected-grade.md
const EXPECTED_CUTS = { 1: [44, 39, 34, 28, 21, 16, 10, 7], 2: [45, 40, 34, 29, 22, 16, 11, 7] };
const EXPECTED_YEAR = { 1: '2026', 2: '2025' };

function expectedGrade(exam, score) {
  const i = EXPECTED_CUTS[exam].findIndex(cut => score >= cut);
  return i < 0 ? 9 : i + 1;
}

function expectedCard(exam, score) {
  const grade = expectedGrade(exam, score);
  return h('div', { class: 'est' },
    h('p', {}, '실제 고1 3월 시험(' + EXPECTED_YEAR[exam] + '학년도)이었다면?'),
    h('p', { class: 'big' }, '약 ' + grade + '등급'),
    h('details', {},
      h('summary', {}, '예상 등급컷 보기'),
      h('table', {},
        h('tr', {}, h('th', {}, '등급'), EXPECTED_CUTS[exam].map((_, i) => h('th', {}, String(i + 1)))),
        h('tr', {}, h('th', {}, '점수'), EXPECTED_CUTS[exam].map((cut, i) => h('td', i + 1 === grade ? { class: 'me' } : {}, String(cut)))))),
    h('p', { class: 'sub' }, '실제 고1 학생들의 등급컷과 문항별 오답률로 어림한 값입니다. 고1은 중3까지 배운 학생들이라 참고로만 보세요.'));
}

// 등급을 나누는 누적 비율(%). 서버(Logic.js)와 같은 값입니다.
const CUTS5 = [10, 34, 66, 90, 100];
const CUTS9 = [4, 11, 23, 40, 60, 77, 89, 96, 100];

// 상위 % = 등수 ÷ 인원 (소수 첫째 자리)
function topPercent(rank, n) {
  return String(Math.round(rank / n * 1000) / 10);
}

// 등급 띠: 칸 하나가 한 등급, 칸 경계는 서버와 같은 반올림 등수. ▲는 내 위치.
function levelScale(title, cuts, overall) {
  const n = overall.n, level = title.startsWith('5') ? overall.level5 : overall.level9;
  let prev = 0;
  const segs = cuts.map((cut, i) => {
    const upTo = Math.floor((n * cut * 2 + 100) / 200);
    const width = (upTo - prev) / n * 100;
    prev = upTo;
    return h('div', { class: 'seg' + (i + 1 === level ? ' me' : ''), style: 'width:' + width + '%' }, width >= 6 ? String(i + 1) : '');
  });
  const left = (overall.rank - 0.5) / n * 100;
  return h('div', { class: 'scale', role: 'img', 'aria-label': title + ' ' + level + '등급, 상위 ' + topPercent(overall.rank, n) + '%' },
    h('div', { class: 'label', 'aria-hidden': 'true' }, h('span', {}, title), h('span', {}, level + '등급')),
    h('div', { class: 'track', 'aria-hidden': 'true' }, segs),
    h('div', { class: 'marker', 'aria-hidden': 'true' }, h('span', { style: 'left:' + left + '%' }, '나')),
    h('div', { class: 'ends', 'aria-hidden': 'true' }, h('span', {}, '1등 쪽'), h('span', {}, n + '등 쪽')));
}

// 접속 QR 코드 그림(SVG). qrcode/qrcode.js(MIT)로 만듭니다.
function qrSvg(text) {
  if (!window.qrcode) return h('p', { class: 'notice' }, 'QR 코드를 만들지 못했습니다. 주소를 직접 알려 주세요.');
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const size = q.getModuleCount(), margin = 2;
  let d = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) if (q.isDark(r, c)) d += 'M' + (c + margin) + ' ' + (r + margin) + 'h1v1h-1z';
  }
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 ' + (size + margin * 2) + ' ' + (size + margin * 2));
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', '접속 QR 코드');
  const bg = document.createElementNS(ns, 'rect');
  bg.setAttribute('width', '100%'); bg.setAttribute('height', '100%'); bg.setAttribute('fill', '#fff');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', d); path.setAttribute('fill', '#000');
  svg.append(bg, path);
  return svg;
}

function questionRow(q, i, changed) {
  const error = h('span', { class: 'bad', role: 'alert' });
  const label = q.no + '번';
  let control, check = () => true, focus = () => {};
  const set = value => { state.answers[i] = value; saveDraft(); changed(); };
  if (q.type === 'choice') {
    const buttons = [1, 2, 3, 4, 5].map(n => h('button', {
      class: 'mark', type: 'button', 'aria-label': label + ' ' + n, 'aria-pressed': String(state.answers[i] === String(n)),
      onclick: () => {
        set(state.answers[i] === String(n) ? '' : String(n));
        buttons.forEach((b, k) => b.setAttribute('aria-pressed', String(state.answers[i] === String(k + 1))));
      },
    }, String(n)));
    control = h('div', { class: 'marks', role: 'group', 'aria-label': label + ' 5지선다' }, buttons);
  } else {
    const input = h('input', { inputmode: 'numeric', autocomplete: 'off', maxlength: 12, 'aria-label': label + ' 단답형', oninput: () => { error.textContent = ''; set(input.value); } });
    input.value = state.answers[i];
    check = () => {
      const r = normalizeShort(input.value);
      error.textContent = r.ok ? '' : r.reason;
      if (r.ok) { input.value = r.value; set(r.value); }
      return r.ok;
    };
    focus = () => input.focus();
    input.addEventListener('blur', check);
    control = h('div', {}, input, h('span', { class: 'hint' }, ' 단답형, 수만 입력'));
  }
  return { el: h('div', { class: 'q' }, h('div', { class: 'no' }, String(q.no)), h('div', { class: 'ans' }, control, error)), check, focus };
}

function answerList(form) {
  return h('ul', { class: 'list' }, form.map((q, i) =>
    h('li', { class: state.answers[i] === '' ? 'blank' : '' },
      h('small', {}, q.no + '번'), h('b', {}, q.type ? showAnswer(q.type, state.answers[i]) : state.answers[i] || '미응답'))));
}

function explainBox(item) {
  const explain = h('div', { class: 'explain' });
  explain.innerHTML = renderMath(item.explain);
  return h('details', { open: item.mark !== '정답' },
    h('summary', {}, item.no + '번', h('span', { class: 'tag ' + markClass(item.mark) }, item.mark), h('span', { class: 'tag sub' }, item.points + '점')),
    h('div', { class: 'body' },
      h('p', {}, '내 답 ', h('b', {}, showAnswer(item.type, item.mine)), ' · 정답 ', h('b', {}, showAnswer(item.type, item.correct))),
      h('p', { class: 'sub' }, item.unit),
      item.figure && h('img', { alt: item.no + '번 해설 그림', src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(item.figure) }),
      explain));
}

function render() {
  const bar = document.getElementById('bar');
  const inExam = ['input', 'confirm', 'sending', 'failed', 'unknown', 'result'].includes(state.screen);
  bar.replaceChildren(...(state.cred ? [
    h('div', {}, h('strong', {}, inExam ? examName(state.exam) + ' 시험' : '고1 모의고사 체험'), ' ', h('span', { class: 'who' }, state.cred.id + ' ' + state.view.student.name)),
    h('button', { class: 'btn small', onclick: logout }, '로그아웃'),
  ] : []));
  document.getElementById('app').replaceChildren(...screens[state.screen]().flat().filter(Boolean));
}

// 뒤로 가기로 예전 화면이 되살아나면 처음부터 다시 엽니다.
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });

/* ---------- 예시 모드 (실제 정답과 해설은 넣지 않습니다) ---------- */

const demo = {
  scene: 'open',
  sent: {},
  scenes: {
    open: '1차 제출 받는 중', closed: '1차 마감, 결과 기다리는 중', first: '1차만 공개',
    all: '1·2차 모두 공개', one: '모두 공개, 2차는 결석', ready: '시작 전',
  },
};

function demoServer(payload) {
  if (payload.action === 'submit') demo.sent[payload.exam] = { at: Date.now(), count: payload.answers.filter(a => a !== '').length };
  const view = demoView(payload);
  return new Promise(done => setTimeout(() => done({ ok: true, view }), 500));
}

function demoView(payload) {
  const status = { ready: ['준비 중', '준비 중'], open: ['제출 받기', '준비 중'], closed: ['마감', '준비 중'], first: ['공개', '제출 받기'], all: ['공개', '공개'], one: ['공개', '공개'] }[demo.scene];
  const shorts = { 1: [3, 10, 11, 14, 16], 2: [3, 6, 11, 12, 15, 16] };
  const points = { 1: [2, 2, 3, 3, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4], 2: [2, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4] };
  const exams = [1, 2].map((exam, k) => {
    const form = Array.from({ length: points[exam].length }, (_, i) => ({ no: i + 1, type: shorts[exam].includes(i + 1) ? 'short' : 'choice', points: points[exam][i] }));
    const sent = demo.sent[exam] || (status[k] === '공개' || status[k] === '마감' ? { at: Date.now(), count: 13 } : null);
    const submitted = !!sent && !(demo.scene === 'one' && exam === 2);
    return {
      exam, status: status[k], submitted, submittedAt: submitted ? sent.at : null, answeredCount: submitted ? sent.count : 0,
      form: status[k] === '제출 받기' && !submitted ? form : null,
      result: status[k] === '공개' && submitted ? demoResult(form) : null,
    };
  });
  const overall = { all: { total: 76, max: 103, rank: 32, n: 148, level5: 2, level9: 3 }, one: { missing: true } }[demo.scene] || null;
  return { student: { id: payload.id, name: payload.name }, exams, overall };
}

function demoResult(form) {
  const samples = {
    2: ['오답', '예시: 직사각형의 넓이', '필요한 개념: (직사각형의 넓이) = (가로) × (세로)\n풀이: 가로가 $a$, 세로가 $\\dfrac{1}{2}$이면 넓이는 $\\dfrac{a}{2}$입니다.\n답: ①'],
    5: ['미응답', '예시: 거듭제곱', '필요한 개념: 같은 수를 여러 번 곱한 것을 거듭제곱으로 나타냅니다.\n풀이: $2\\times2\\times2=2^3=8$이고, 선분은 $\\overline{\\mathrm{AB}}$처럼, 순환소수는 $0.\\dot{3}$처럼 나타냅니다.\n답: ①'],
  };
  const items = form.map(q => {
    const [mark, unit, explain] = samples[q.no] || ['정답', '예시 단원', '실제 해설이 들어갈 자리입니다.'];
    const correct = q.type === 'choice' ? '1' : '100';
    return { ...q, mark, unit, explain, correct, mine: mark === '정답' ? correct : mark === '오답' ? '2' : '', figure: '' };
  });
  const sum = list => list.reduce((total, q) => total + q.points, 0);
  return { score: sum(items.filter(i => i.mark === '정답')), max: sum(items), items };
}

function startDemo() {
  const box = document.getElementById('demo');
  box.hidden = false;
  const select = h('select', { 'aria-label': '예시 상황', onchange: () => { demo.scene = select.value; demo.sent = {}; if (state.cred) refresh(); } },
    Object.entries(demo.scenes).map(([value, label]) => h('option', { value }, label)));
  box.append('예시 화면입니다. 실제로 제출되지 않습니다.', select);
}

if (!SERVER_URL && window.sendRequest === sendRequest) startDemo();
render();
