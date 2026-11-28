import {
  CATEGORIES, STUDY_STORAGE_KEY, getStats, loadState, mergeQuestions, saveState, selectQuestions, validatePack,
} from './study.mjs';
import { mountAfternoon } from './afternoon.mjs';

const icons = {
  home: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.2"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.2"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.2"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.2"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 2.5H20v19H6.5A2.5 2.5 0 0 1 4 19V5a2.5 2.5 0 0 1 2.5-2.5Z"/><path d="M8 7h8m-8 4h6"/>',
  chart: '<path d="M3 3v17h18M8 15v-4m5 4V7m5 8V4"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14a8 3 0 0 0 16 0V5M4 12a8 3 0 0 0 16 0"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  shuffle: '<path d="M3 6h3c4 0 5 12 10 12h5m-4-4 4 4-4 4M3 18h3c1.6 0 2.7-1.9 3.5-3.5M14 8.5C14.6 7 15.5 6 17 6h4m-4-4 4 4-4 4"/>',
  rotate: '<path d="M3 12a9 9 0 1 1 2.6 6.4M3 5v7h7"/><path d="M12 8v4l3 2"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5"/>',
  code: '<path d="m8 6-6 6 6 6m8-12 6 6-6 6M14 4l-4 16"/>',
  headphones: '<path d="M3 14v-3a9 9 0 0 1 18 0v3"/><rect x="3" y="13" width="5" height="7" rx="2"/><rect x="16" y="13" width="5" height="7" rx="2"/>',
  shield: '<path d="M12 22s8-3.5 8-10V5l-8-3-8 3v7c0 6.5 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
  clipboard: '<rect x="5" y="5" width="14" height="16" rx="2"/><rect x="9" y="2.5" width="6" height="5" rx="1"/><path d="M9 12h6m-6 4h6"/>',
  scale: '<path d="M12 3v17m-6 1h12M3 7h18M6 7l-4 8h8L6 7Zm12 0-4 8h8l-4-8Z"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  play: '<path d="m8 5 11 7-11 7V5Z" fill="currentColor" stroke-linejoin="round"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
  download: '<path d="M12 3v13m-5-5 5 5 5-5M4 17v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  signal: '<path d="M4.5 9a12 12 0 0 1 15 0M7.5 12.5a7 7 0 0 1 9 0m-6 3.5a2.5 2.5 0 0 1 3 0"/><circle cx="12" cy="19" r=".8" fill="currentColor"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  spark: '<path d="M12 2v5m0 10v5M2 12h5m10 0h5M5 5l3.5 3.5m7 7L19 19m0-14-3.5 3.5m-7 7L5 19"/>',
};

const pages = [
  { id: 'home', label: 'ホーム', title: '学習ダッシュボード', icon: 'home' },
  { id: 'study', label: '問題演習', title: '問題演習', icon: 'book' },
  { id: 'afternoon', label: '午後試験', title: '午後試験', icon: 'clipboard' },
  { id: 'history', label: '学習履歴', title: '学習履歴', icon: 'chart' },
  { id: 'manage', label: '問題管理', title: '問題管理', icon: 'database' },
];
const modes = { random: 'ランダム演習', category: '分野別演習', review: '間違えた問題の復習' };
const marks = ['ア', 'イ', 'ウ', 'エ'];
const categoryById = new Map(CATEGORIES.map((category) => [category.id, category]));
const main = document.querySelector('#main-content');
const dateFormat = new Intl.DateTimeFormat('ja-JP', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
let storage;
try { storage = window.localStorage; } catch { /* Saving errors are shown when a change is made. */ }
let state = loadState(storage);
let baseQuestions = [];
let questions = [];
let questionsById = new Map();
let ready = false;
let offlineReady = false;
let historyLimit = 10;
let toastTimer;
let disposeAfternoon;

function icon(name, size = 22) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function pageId() {
  const id = location.hash.slice(1) || 'home';
  return id === 'quiz' || pages.some((page) => page.id === id) ? id : 'home';
}

function navigate(id) {
  if (pageId() === id) {
    render(true);
  } else {
    location.hash = id;
  }
}

function renderChrome() {
  const current = pageId();
  const active = current === 'quiz' ? 'study' : current;
  const links = pages.map(({ id, label, icon: symbol }) => `<a href="#${id}" ${id === active ? 'aria-current="page"' : ''}>${icon(symbol, 19)}<span>${label}</span></a>`).join('');
  document.querySelector('#side-nav').innerHTML = links;
  document.querySelector('#bottom-nav').innerHTML = links;
  document.querySelector('#breadcrumb').textContent = pages.find((page) => page.id === active).title;
  document.querySelector('#goal').innerHTML = `${icon('calendar', 16)} <span>学習目標 <strong>2027年3月</strong></span>`;
  document.querySelector('#sidebar-footer').innerHTML = `
    <div class="storage-note">${icon(offlineReady ? 'signal' : 'shield', 18)}
      <div><strong>${offlineReady ? 'オフライン対応' : 'この端末に保存'}</strong>
        <small>${offlineReady ? '学習データはこの端末に保存' : '学習履歴を自動保存'}</small></div>
    </div>`;
}

function rebuildQuestions() {
  // A bundled ID takes precedence if a future release ships an existing local ID.
  const bundledIds = new Set(baseQuestions.map(({ id }) => id));
  questions = mergeQuestions(baseQuestions, state.customQuestions.filter(({ id }) => !bundledIds.has(id)));
  questionsById = new Map(questions.map((question) => [question.id, question]));
}

function notify(message, error = false) {
  const toast = document.querySelector('#toast');
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.toggle('toast-error', error);
  toast.classList.add('toast-visible');
  toastTimer = setTimeout(() => toast.classList.remove('toast-visible'), 4800);
}

function persist() {
  try {
    saveState(storage, state);
    return true;
  } catch {
    notify('この端末に保存できませんでした。ブラウザーの保存設定や空き容量を確認してください。', true);
    return false;
  }
}

function metric(label, value, detail, symbol, color) {
  return `<div class="metric panel"><span class="icon-box ${color}">${icon(symbol, 20)}</span>
    <div><div class="metric-label">${label}</div><div class="metric-value">${value}</div><div class="metric-detail">${detail}</div></div></div>`;
}

function mastery(stats) {
  const rows = stats.categories.map(({ label, icon: symbol, total, uniqueCorrect, uniqueAnswered }) => {
    const percent = total ? Math.round(100 * uniqueCorrect / total) : 0;
    return `<div class="mastery-row">
      <span class="category-symbol">${icon(symbol, 17)}</span>
      <span class="mastery-label">${label}</span>
      <div class="bar-track" role="progressbar" aria-label="${label}の習熟度" aria-valuenow="${percent}" aria-valuetext="${total}問中${uniqueCorrect}問を習得"><span style="width:${percent}%"></span></div>
      <span class="mastery-value">${uniqueAnswered ? `${percent}%` : '未学習'}</span>
    </div>`;
  }).join('');
  return `<section class="panel mastery-panel" aria-labelledby="mastery-title">
    <div class="section-heading"><div><h2 id="mastery-title">分野別の習熟度</h2><p>各分野の全問題に占める、直近で正解した問題の割合</p></div><span class="section-icon">${icon('chart', 19)}</span></div>
    <div class="mastery-chart">${rows}</div>
  </section>`;
}

function activeSession() {
  const session = state.session;
  return session && !session.completed && session.ids.every((id) => questionsById.has(id)) ? session : null;
}

function home(stats) {
  const percent = stats.total ? Math.round(100 * stats.uniqueAnswered / stats.total) : 0;
  const resume = activeSession();
  return `${intro('学習ダッシュボード', 'IPA プロジェクトマネージャ試験対策')}
  <section class="hero" aria-labelledby="hero-title">
    <div class="hero-copy">
      <div class="hero-subject">${icon('book', 15)} 科目A-2 ／ 午前Ⅱ</div>
      <h2 id="hero-title">通勤時間で、<br>午前Ⅱ対策。</h2>
      <p>${resume ? `${modes[resume.mode]}を途中から再開できます。` : '1回5問から。スキマ時間に4択演習。'}</p>
      <button class="button button-mint" type="button" ${resume ? 'data-action="resume"' : 'data-start="random" data-size="5"'}>${icon('play', 16)} ${resume ? '演習を再開' : '5問の演習をはじめる'}</button>
    </div>
    <div class="hero-visual">
      <div class="orbit orbit-outer"></div><div class="orbit orbit-inner"></div>
      <span class="orbit-star">${icon('spark', 23)}</span><span class="orbit-dot"></span>
      <div class="hero-ring" style="--progress:${percent}%">
        <div><span class="ring-label">学習済み</span><strong>${stats.uniqueAnswered}<small> / ${stats.total}問</small></strong></div>
      </div>
    </div>
  </section>
  <section class="metrics" aria-label="学習の統計">
    ${metric('学習済み', `${stats.uniqueAnswered}<small> / ${stats.total}問</small>`, '一度でも解答した問題', 'book', 'lavender')}
    ${metric('正答率', stats.answered ? `${stats.accuracy}<small>%</small>` : '—', stats.answered ? `全${stats.answered}回の解答から集計` : '解答すると表示', 'target', 'mint')}
    ${metric('要復習', `${stats.reviewCount}<small> 問</small>`, '直近の解答が不正解', 'rotate', 'peach')}
  </section>
  <div class="home-columns">
    ${mastery(stats)}
    <section class="panel shortcuts-panel" aria-labelledby="shortcuts-title">
      <div class="section-heading"><div><h2 id="shortcuts-title">演習メニュー</h2><p>学習方法を選ぶ</p></div><span class="section-icon">${icon('book', 19)}</span></div>
      <div class="shortcut-list">
        ${shortcut('shuffle', 'lavender', 'ランダム演習', '全分野からランダムに5問', 'button', 'data-start="random" data-size="5"')}
        ${shortcut('layers', 'mint', '分野別演習', '7分野から選んで学習', 'a', 'href="#study"')}
        ${shortcut('rotate', 'peach', '間違えた問題を復習', stats.reviewCount ? `${stats.reviewCount}問が復習できます` : '不正解になるとここに追加', 'button', 'data-start="review" data-size="5"')}
      </div>
      <a class="text-link" href="#history">学習履歴を見る</a>
    </section>
  </div>`;
}

function shortcut(symbol, color, title, detail, element, attributes) {
  const type = element === 'button' ? 'type="button"' : '';
  return `<${element} class="shortcut" ${type} ${attributes}><span class="icon-box ${color}">${icon(symbol, 19)}</span>
    <span><strong>${title}</strong><small>${detail}</small></span></${element}>`;
}

function intro(title, detail) {
  return `<div class="intro"><h1 id="page-title" tabindex="-1">${title}</h1><p>${detail}</p></div>`;
}

function study(stats) {
  const session = activeSession();
  return `${intro('問題演習', '科目A-2（旧・午前Ⅱ）の4択問題')}
    ${session ? `<div class="resume-banner">${icon('play', 21)}<div><strong>途中の演習があります</strong><span>${modes[session.mode]} · ${session.index + 1} / ${session.ids.length}問</span></div><button class="button button-primary" type="button" data-action="resume">再開する</button></div>` : ''}
    <div class="mode-grid">
      <section class="panel mode-card">
        <span class="icon-box lavender">${icon('shuffle')}</span>
        <h2>ランダム演習</h2><p>全${stats.total}問からランダムに出題します。</p>
        <div class="button-group">
          <button class="button button-primary" type="button" data-start="random" data-size="5">5問</button>
          <button class="button button-outline" type="button" data-start="random" data-size="10">10問</button>
          <button class="button button-outline" type="button" data-start="random" data-size="${stats.total}">全${stats.total}問</button>
        </div>
      </section>
      <section class="panel mode-card">
        <span class="icon-box peach">${icon('rotate')}</span>
        <h2>間違えた問題を復習</h2><p>${stats.reviewCount ? `直近で間違えた${stats.reviewCount}問を練習できます。` : '直近で間違えた問題がここに表示されます。'}</p>
        <button class="button button-primary" type="button" data-start="review" data-size="${stats.reviewCount}" ${!stats.reviewCount ? 'disabled' : ''}>復習をはじめる</button>
      </section>
    </div>
    <section class="panel categories-panel">
      <div class="section-heading"><div><h2>分野別演習</h2><p>分野を選ぶと、その分野の問題をランダム順で出題します。</p></div></div>
      <div class="category-grid">${stats.categories.map(({ id, label, icon: symbol, uniqueAnswered, total }) => `
        <button class="category-button" type="button" data-start="category" data-category="${id}" data-size="${total}" ${!total ? 'disabled' : ''}>
          <span class="icon-box lavender">${icon(symbol, 19)}</span><span><strong>${label}</strong><small>${uniqueAnswered} / ${total}問 学習済み</small></span>
        </button>`).join('')}</div>
    </section>`;
}

function quiz() {
  const session = state.session;
  if (!session || session.ids.some((id) => !questionsById.has(id))) {
    return `${intro('問題演習', '出題方法を選んで演習をはじめましょう。')}<a class="button button-primary" href="#study">演習メニューへ</a>`;
  }
  if (session.completed) return result(session);
  const question = questionsById.get(session.ids[session.index]);
  const attempt = session.answers[session.index];
  const category = categoryById.get(question.category);
  const progress = Math.round(100 * (session.index + Number(Boolean(attempt))) / session.ids.length);
  return `<div class="quiz-width">
    <div class="quiz-top"><a class="text-link" href="#study">演習メニュー</a><span>${modes[session.mode]}</span></div>
    <div class="quiz-progress"><span>進捗</span><strong>${session.index + 1} / ${session.ids.length}問</strong></div>
    <div class="bar-track quiz-bar" role="progressbar" aria-label="演習の進捗" aria-valuenow="${progress}"><span style="width:${progress}%"></span></div>
    <section class="panel question-panel">
      <div class="question-meta"><span class="tag">${icon(category.icon, 15)} ${category.label}</span><span>${escapeHtml(question.source)}</span></div>
      <h1 id="page-title" tabindex="-1">${escapeHtml(question.prompt)}</h1>
      <form id="quiz-form">
        <fieldset class="choices" ${attempt ? 'disabled' : ''}><legend class="sr-only">選択肢</legend>
          ${question.choices.map((choice, index) => {
            const correct = attempt && index === question.answer;
            const wrong = attempt && index === attempt.choice && !attempt.correct;
            return `<label class="choice ${correct ? 'choice-correct' : ''} ${wrong ? 'choice-wrong' : ''}">
              <input type="radio" name="choice" value="${index}" ${session.choice === index ? 'checked' : ''}>
              <span class="choice-letter">${marks[index]}</span><span class="choice-text">${escapeHtml(choice)}</span>
              ${correct ? `<span class="choice-status">${icon('check', 18)}<span class="sr-only">正解</span></span>` : ''}
              ${wrong ? `<span class="choice-status">${icon('close', 18)}<span class="sr-only">選択した不正解</span></span>` : ''}
            </label>`;
          }).join('')}
        </fieldset>
        ${attempt ? '' : `<div class="quiz-actions"><button id="submit-answer" class="button button-primary" type="submit" ${session.choice === null ? 'disabled' : ''}>解答する</button></div>`}
      </form>
      ${attempt ? `<section class="explanation ${attempt.correct ? 'is-correct' : 'is-wrong'}">
        <h2 id="answer-feedback" tabindex="-1">${icon(attempt.correct ? 'check' : 'close', 20)} ${attempt.correct ? '正解' : '不正解'} <span>正解は「${marks[question.answer]}」</span></h2>
        <h3>解説</h3><p>${escapeHtml(question.explanation)}</p>
      </section>
      <div class="quiz-actions"><button class="button button-primary" type="button" data-action="next">${session.index + 1 === session.ids.length ? '結果を見る' : '次の問題へ'}</button></div>` : ''}
    </section>
  </div>`;
}

function result(session) {
  const correct = session.answers.filter((attempt) => attempt.correct).length;
  const rate = Math.round(100 * correct / session.ids.length);
  return `<div class="quiz-width">
    ${intro('演習結果', `${modes[session.mode]} · 全${session.ids.length}問`)}
    <section class="panel result-panel">
      <span class="icon-box mint">${icon('check', 24)}</span>
      <h2>正答率</h2><div class="result-rate">${rate}<small>%</small></div>
      <p>${session.ids.length}問中 ${correct}問正解</p>
      <div class="button-group">
        <a class="button button-primary" href="#study">次の演習を選ぶ</a>
        ${correct < session.ids.length ? `<button class="button button-outline" type="button" data-start="review" data-size="${questions.length}">間違えた問題を復習</button>` : ''}
        <a class="button button-outline" href="#history">学習履歴を見る</a>
      </div>
    </section>
  </div>`;
}

function history(stats) {
  const attempts = state.attempts.filter(({ questionId }) => questionsById.has(questionId)).slice().reverse();
  return `${intro('学習履歴', '解答の記録と分野ごとの習熟度')}
    <div class="metrics">
      ${metric('解答回数', `${stats.answered}<small> 回</small>`, `今日の解答 ${stats.todayAnswered}回`, 'book', 'lavender')}
      ${metric('正答率', stats.answered ? `${stats.accuracy}<small>%</small>` : '—', `正解 ${stats.correct}回`, 'target', 'mint')}
      ${metric('連続学習', `${stats.streak}<small> 日</small>`, '解答した日をカウント', 'calendar', 'peach')}
    </div>
    <div class="history-layout">
      ${mastery(stats)}
      <section class="panel history-panel">
        <div class="section-heading"><div><h2>解答の記録</h2><p>新しい順に表示</p></div></div>
        ${attempts.length ? `<ul class="history-list">${attempts.slice(0, historyLimit).map(({ questionId, correct, at }) => {
          const question = questionsById.get(questionId);
          return `<li><span class="history-status ${correct ? 'correct' : 'wrong'}">${icon(correct ? 'check' : 'close', 16)}${correct ? '正解' : '不正解'}</span>
            <div><strong>${escapeHtml(question.prompt)}</strong><small>${categoryById.get(question.category).label} · ${dateFormat.format(new Date(at))}</small></div></li>`;
        }).join('')}</ul>
        ${attempts.length > historyLimit ? '<button class="button button-outline" type="button" data-action="more-history">さらに表示</button>' : ''}`
        : `<div class="empty-state"><span class="icon-box lavender">${icon('chart')}</span><p>最初の演習を解くと、ここに履歴が表示されます。</p><a class="text-link" href="#study">問題演習を選ぶ</a></div>`}
      </section>
    </div>`;
}

function manage() {
  return `${intro('問題管理', '自作問題を入力するか、JSONファイルからまとめて追加できます。')}
    <div class="manage-summary"><span class="icon-box lavender">${icon('database')}</span><div><strong>${questions.length}問</strong><span>登録済み · オリジナル ${baseQuestions.length}問 ／ 追加 ${questions.length - baseQuestions.length}問</span></div></div>
    <div class="manage-layout">
      <section class="panel manage-panel">
        <div class="section-heading"><div><h2>問題を入力</h2><p>追加した問題はこの端末で出題されます。</p></div></div>
        <form id="question-form" class="question-form">
          <label>分野<select name="category" required>${CATEGORIES.map(({ id, label }) => `<option value="${id}">${label}</option>`).join('')}</select></label>
          <label>問題文<textarea name="prompt" rows="3" required></textarea></label>
          <fieldset><legend>選択肢</legend><div class="form-choices">${marks.map((mark, index) => `<label>${mark}<input type="text" name="option${index}" required></label>`).join('')}</div></fieldset>
          <label>正解<select name="answer" required><option value="">選択してください</option>${marks.map((mark, index) => `<option value="${index}">${mark}</option>`).join('')}</select></label>
          <label>解説<textarea name="explanation" rows="4" required></textarea></label>
          <p id="form-status" class="form-status" role="status" hidden></p>
          <button class="button button-primary" type="submit">${icon('plus', 19)} 問題を追加</button>
        </form>
      </section>
      <section class="panel manage-panel import-panel">
        <div class="section-heading"><div><h2>JSONを読み込む</h2><p>PM Master形式の問題をまとめて追加します。</p></div></div>
        <form id="import-form" class="question-form">
          <label>問題ファイル<input type="file" name="pack" accept=".json,application/json" required></label>
          <p id="import-status" class="form-status" role="status" hidden></p>
          <button class="button button-primary" type="submit">${icon('upload', 18)} 読み込む</button>
          <button class="button button-outline" type="button" data-action="template">${icon('download', 18)} JSONのひな形</button>
        </form>
      </section>
    </div>`;
}

function render(focus = false) {
  renderChrome();
  const current = pageId();
  if (current === 'afternoon') {
    disposeAfternoon ??= mountAfternoon(main, { storage, notify, focus });
    return;
  }
  if (disposeAfternoon) {
    disposeAfternoon();
    disposeAfternoon = undefined;
  }
  if (!ready) return;
  const stats = getStats(questions, state.attempts);
  const view = { home, study, quiz, history, manage }[current];
  main.innerHTML = view(stats);
  main.removeAttribute('aria-busy');
  if (focus) {
    window.scrollTo(0, 0);
    document.querySelector('#page-title')?.focus({ preventScroll: true });
  }
}

function startSession(mode, category, size) {
  const selected = selectQuestions(questions, state.attempts, { mode, category, size });
  if (!selected.length) {
    notify('今は復習する問題がありません。');
    return;
  }
  if (activeSession() && !window.confirm('途中の演習を終了して、新しい演習をはじめますか？ これまでの解答は履歴に残ります。')) return;
  state.session = {
    mode, category: category || null, ids: selected.map(({ id }) => id),
    index: 0, choice: null, answers: [], completed: false,
  };
  persist();
  navigate('quiz');
}

function answerQuestion() {
  const session = activeSession();
  if (!session || session.choice === null || session.answers[session.index]) return;
  const question = questionsById.get(session.ids[session.index]);
  const attempt = {
    questionId: question.id, choice: session.choice, correct: session.choice === question.answer, at: new Date().toISOString(),
  };
  session.answers.push(attempt);
  state.attempts.push(attempt);
  persist();
  render();
  document.querySelector('#answer-feedback')?.focus();
}

function nextQuestion() {
  const session = activeSession();
  if (!session?.answers[session.index]) return;
  if (session.index + 1 === session.ids.length) {
    session.completed = true;
  } else {
    session.index += 1;
    session.choice = null;
  }
  persist();
  render(true);
}

function showFormStatus(element, message) {
  element.hidden = false;
  element.textContent = message;
}

function addQuestions(pack) {
  const incoming = validatePack(pack);
  const combined = mergeQuestions(questions, incoming);
  const added = combined.slice(questions.length);
  if (!added.length) return 0;

  const nextState = { ...state, customQuestions: [...state.customQuestions, ...added] };
  try {
    saveState(storage, nextState);
  } catch {
    throw new Error('問題を保存できませんでした。ブラウザーの保存設定や空き容量を確認してください。');
  }
  state = nextState;
  rebuildQuestions();
  return added.length;
}

function saveManualQuestion(form) {
  const values = new FormData(form);
  const entry = {
    id: `custom-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`,
    section: 'am2', category: values.get('category'), prompt: values.get('prompt'),
    choices: marks.map((_, index) => values.get(`option${index}`)),
    answer: Number(values.get('answer')), explanation: values.get('explanation'), source: '自作問題',
  };
  try {
    addQuestions({ version: 1, questions: [entry] });
    render();
    document.querySelector('#question-form select')?.focus({ preventScroll: true });
    notify('問題を1問追加しました。');
  } catch (error) {
    showFormStatus(form.querySelector('#form-status'), error.message);
  }
}

async function importQuestionPack(form) {
  const file = form.elements.pack.files[0];
  if (!file) return;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    let contents;
    try {
      contents = await file.text();
    } catch {
      throw new Error('ファイルを開けませんでした。端末に保存したJSONファイルを選び直してください。');
    }
    let pack;
    try {
      pack = JSON.parse(contents.replace(/^\uFEFF/, ''));
    } catch {
      throw new Error('JSONファイルを読み込めません。形式を確認してください。');
    }
    const count = addQuestions(pack);
    if (pageId() === 'manage') {
      render();
      document.querySelector('#import-form input')?.focus({ preventScroll: true });
    }
    notify(count ? `問題を${count}問追加しました。` : 'このファイルの問題はすべて登録済みです。');
  } catch (error) {
    if (form.isConnected) showFormStatus(form.querySelector('#import-status'), error.message);
    else notify(error.message, true);
  } finally {
    button.disabled = false;
  }
}

function downloadTemplate() {
  const example = {
    ...baseQuestions[0], id: 'sample-custom-001', source: '自作問題',
  };
  const blob = new Blob([JSON.stringify({ version: 1, questions: [example] }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'pm-master-template.json';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

main.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  const { start, category, size, action } = button.dataset;
  if (start) startSession(start, category, Number(size));
  if (action === 'resume') navigate('quiz');
  if (action === 'next') nextQuestion();
  if (action === 'template') downloadTemplate();
  if (action === 'retry') location.reload();
  if (action === 'more-history') {
    historyLimit += 10;
    render();
    const control = main.querySelector('[data-action="more-history"]') || main.querySelector('.history-panel h2');
    control?.setAttribute('tabindex', '0');
    control?.focus({ preventScroll: true });
  }
});

main.addEventListener('change', (event) => {
  if (event.target.name !== 'choice' || !activeSession()) return;
  state.session.choice = Number(event.target.value);
  document.querySelector('#submit-answer').disabled = false;
  persist();
});

main.addEventListener('submit', (event) => {
  event.preventDefault();
  if (event.target.id === 'quiz-form') answerQuestion();
  if (event.target.id === 'question-form') saveManualQuestion(event.target);
  if (event.target.id === 'import-form') importQuestionPack(event.target);
});

document.querySelector('.skip-link').addEventListener('click', (event) => {
  event.preventDefault();
  main.focus();
});
window.addEventListener('hashchange', () => render(true));
window.addEventListener('storage', (event) => {
  if (!ready || (event.key !== STUDY_STORAGE_KEY && event.key !== null)) return;
  state = loadState(storage);
  rebuildQuestions();
  // Keep a question-entry form in place until the user submits or navigates away.
  if (pageId() !== 'manage') render();
});

async function loadApp() {
  render();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready).then(() => {
      offlineReady = true;
      renderChrome();
    }).catch(() => {});
  }
  try {
    const response = await fetch('./data/questions.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    baseQuestions = validatePack(await response.json());
    rebuildQuestions();
    ready = true;
    render();
  } catch {
    if (pageId() === 'afternoon') return;
    main.removeAttribute('aria-busy');
    main.innerHTML = '<section class="panel loading" role="alert"><h1>問題データを読み込めませんでした</h1><p>初回はオンラインで開いてください。パソコンでは、READMEの手順でサーバーを起動します。</p><button class="button button-primary" type="button" data-action="retry">再読み込み</button></section>';
  }
}

loadApp();
