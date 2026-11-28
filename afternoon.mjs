import {
  AFTERNOON_STORAGE_KEY, B2_CRITERIA, SECTION_RULES, countAnswerCharacters, createAfternoonSession, getAnswerChecks, getRemainingSeconds,
  getSelfScore, loadAfternoonState, saveAfternoonState, submitAfternoonSession, validateAfternoonExam,
} from './afternoon-core.mjs';

const defaultEdition = {
  year: 2025,
  title: '2025年度（令和7年度 秋期）',
  paths: {
    b1: './data/afternoon-b1.json',
    b2: './data/afternoon-b2.json',
  },
};
const archiveFile = './data/afternoon-archive/index.json';
const markerColors = { red: '#e44f62', blue: '#4c93ec', yellow: '#f9d408' };
const markerWidths = { 2: 6, 4: 13, 8: 23 };
const paperWidth = 720;
const marksLabel = { pointer: 'ポインター', red: '赤', blue: '青', yellow: '黄', erase: '消しゴム' };
const dateFormat = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short' });
const svgNamespace = 'http://www.w3.org/2000/svg';

function html(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function action(label, command, attributes = '', style = 'outline') {
  return `<button class="button button-${style}" type="button" data-cbt="${command}" ${attributes}>${label}</button>`;
}

function clockText(seconds) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((value) => String(value).padStart(2, '0')).join(':');
}

function scoreText(result, exam) {
  const score = getSelfScore(result, exam);
  if (score === null) return '採点待ち';
  if (exam.section === 'b1') return `${score} / 100 点`;
  return `${score.earned} / ${score.max} 点${score.graded < score.total ? '（評価途中）' : ''}`;
}

function heading(title, description) {
  return `<header class="intro"><h1 tabindex="-1" id="page-title">${title}</h1><p>${description}</p></header>`;
}

function answerControl(field, value) {
  const attributes = `id="answer-${html(field.id)}" data-answer="${html(field.id)}" aria-describedby="count-${html(field.id)}"`;
  if (field.choices?.length) {
    const options = field.choices.map((choice) => `<option value="${html(choice)}" ${value === choice ? 'selected' : ''}>${html(choice)}</option>`).join('');
    return `<select ${attributes}><option value="">選択してください</option>${options}</select>`;
  }
  const rows = field.max > 300 ? 10 : field.max > 80 ? 4 : 2;
  return `<textarea ${attributes} rows="${rows}" spellcheck="false">${html(value)}</textarea>`;
}

function countLabel(field, text) {
  const length = countAnswerCharacters(text);
  const min = field.min ? `・下限 ${field.min}字` : '';
  return `${length}${field.max ? ` / ${field.max}` : ''} 字${min}`;
}

function closeDialog(root) {
  root.querySelector('dialog[open]')?.close();
}

function distanceToLine(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  const fraction = lengthSquared
    ? Math.min(1, Math.max(0, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared))
    : 0;
  return Math.hypot(point.x - (start.x + fraction * dx), point.y - (start.y + fraction * dy));
}

function pathData(points) {
  const [first, ...tail] = points;
  return first ? `M${first.x} ${first.y}${tail.length ? tail.map(({ x, y }) => ` L${x} ${y}`).join('') : ' l0.1 0'}` : '';
}

export function mountAfternoon(root, { storage, notify, focus = false }) {
  const events = new AbortController();
  const { signal } = events;
  const packs = new Map();
  const examsById = new Map();
  const positions = new Map();
  let editions = [defaultEdition];
  let selectedYear = defaultEdition.year;
  let state = loadAfternoonState(storage);
  let savedRevision = storageRevision();
  let screen = 'menu';
  let reviewedId;
  let tool = 'pointer';
  let width = 4;
  let zoom = 100;
  let divider = 57;
  let scrollMode = 'problem';
  let observer;
  let activeStroke;
  let saveTimer;
  let dirty = false;
  let saveFailed = false;
  let loading = true;
  let preparing = false;

  function storageRevision() {
    try { return storage?.getItem(AFTERNOON_STORAGE_KEY) ?? null; }
    catch { return null; }
  }

  function useLatestRevision(revision, warn) {
    rememberScroll();
    clearTimeout(saveTimer);
    savedRevision = revision;
    state = loadAfternoonState(storage);
    dirty = false;
    if (warn) notify('別のタブで午後試験の記録が更新されました。最新の記録を表示しています。', true);
    const nextView = screen === 'exam' && !currentQuestion() ? 'menu' : screen;
    show(nextView, false);
  }

  function saveNow() {
    clearTimeout(saveTimer);
    if (!dirty) return;
    try {
      const publishedRevision = storageRevision();
      if (publishedRevision !== savedRevision) {
        useLatestRevision(publishedRevision, true);
        return;
      }
      saveAfternoonState(storage, state);
      savedRevision = storageRevision();
      dirty = false;
      saveFailed = false;
    } catch {
      if (!saveFailed) notify('午後試験の記録を保存できません。ブラウザーの保存設定や空き容量を確認してください。', true);
      saveFailed = true;
    }
  }

  function save(immediate = true) {
    dirty = true;
    clearTimeout(saveTimer);
    if (immediate) saveNow();
    else saveTimer = setTimeout(saveNow, 200);
  }

  function sessionExam() {
    return examsById.get(state.session?.examId);
  }

  function currentQuestion(exam = sessionExam()) {
    return exam?.questions.find(({ id }) => id === state.session?.questionId);
  }

  function show(view, shouldFocus = true) {
    observer?.disconnect();
    activeStroke = null;
    screen = view;
    document.body.classList.toggle('cbt-workspace', view === 'exam');
    root.removeAttribute('aria-busy');
    if (view === 'exam') renderExam();
    else if (view === 'review') renderReview();
    else if (view === 'history') renderHistory();
    else renderMenu();
    if (shouldFocus) {
      window.scrollTo(0, 0);
      root.querySelector('#page-title')?.focus({ preventScroll: true });
    }
  }

  function renderMenu() {
    const edition = editions.find(({ year }) => year === selectedYear) ?? defaultEdition;
    const saved = state.session;
    const exam = sessionExam();
    const resume = saved && exam ? `<div class="resume-banner"><div><strong>${html(SECTION_RULES[exam.section].label)}の演習</strong><span>${html(exam.title)} · ${saved.deadline === null ? '時間制限なし' : '本番形式'}</span></div>
      ${action('再開する', 'resume', '', 'primary')}</div>` : '';
    const cards = Object.entries(SECTION_RULES).map(([section, rules]) => {
      const pack = packs.get(edition.paths[section]);
      const kind = section === 'b1' ? '記述式' : '論述式';
      return `<section class="panel cbt-menu-card">
        <span class="cbt-section-tag">${kind}</span>
        <h2>${html(rules.label)}</h2><p>${html(edition.title)} · ${rules.minutes}分 · ${section === 'b1' ? '3問から2問' : '2問から1問'}</p>
        ${pack ? `<div class="button-group">
          ${action('本番形式で始める', 'start', `data-section="${section}" data-mode="exam" ${preparing ? 'disabled' : ''}`, 'primary')}
          ${action('時間制限なし', 'start', `data-section="${section}" data-mode="practice" ${preparing ? 'disabled' : ''}`)}
        </div>` : `<p role="${loading ? 'status' : 'alert'}">${loading ? '問題を読み込み中…' : '問題を読み込めませんでした。'}</p>`}
      </section>`;
    }).join('');
    root.innerHTML = `${heading('午後試験', 'IPAの公開過去問を、PCで記述・論述演習。')}
      ${resume}<label class="cbt-edition">年度・試験期 <select id="cbt-edition" ${preparing ? 'disabled' : ''}>
        ${editions.map(({ year, title }) => `<option value="${year}" ${year === edition.year ? 'selected' : ''}>${html(title)}</option>`).join('')}
      </select></label>
      ${preparing ? '<p class="cbt-prepare-status" role="status">問題ページを準備しています。</p>' : ''}
      <div class="cbt-menu-grid">${cards}</div>
      <div class="cbt-menu-actions">${action('午後試験の実績', 'history')}
        ${!loading && Object.values(edition.paths).some((path) => !packs.has(path)) ? action('問題を再読み込み', 'retry') : ''}</div>`;
  }

  function rememberScroll() {
    if (screen !== 'exam' || !state.session) return;
    positions.set(state.session.questionId, {
      problem: root.querySelector('.cbt-paper-scroll')?.scrollTop ?? 0,
      answers: root.querySelector('.cbt-answers-scroll')?.scrollTop ?? 0,
    });
  }

  function problemBlock(block) {
    if (block.type === 'image') {
      const size = Number.isInteger(block.width) && Number.isInteger(block.height)
        ? `width="${block.width}" height="${block.height}"` : '';
      return `<figure class="cbt-figure"><img src="${html(block.src)}" alt="${html(block.alt)}" ${size}></figure>`;
    }
    return `<p class="cbt-passage">${html(block.text)}</p>`;
  }

  function renderExam() {
    const session = state.session;
    const exam = sessionExam();
    const question = currentQuestion(exam);
    if (!question || !exam) {
      show('menu');
      return;
    }

    const selected = session.selected.includes(question.id);
    const rules = SECTION_RULES[exam.section];
    const allAnswers = session.answers[question.id] ?? {};
    const tabs = exam.questions.map((item) => {
      const itemSelected = session.selected.includes(item.id);
      const itemActive = item.id === question.id;
      return `<button type="button" class="cbt-tab" data-cbt="question" data-question="${html(item.id)}" aria-pressed="${itemActive}" ${itemActive ? 'aria-current="true"' : ''}>
        問${item.number}${itemSelected ? '<span class="cbt-selected">選択中</span>' : ''}</button>`;
    }).join('');
    const markerButtons = Object.entries(marksLabel).map(([mode, label]) => {
      const swatch = markerColors[mode] ? `<span class="cbt-swatch cbt-swatch-${mode}" aria-hidden="true"></span>` : '';
      return action(swatch + label, 'tool', `data-tool="${mode}" aria-pressed="${tool === mode}"`);
    }).join('');
    const fieldCards = question.fields.map((field) => {
      const value = allAnswers[field.id] ?? '';
      const flagged = Boolean(session.flags[question.id]?.[field.id]);
      const fieldStatus = `${field.min && value && countAnswerCharacters(value) < field.min ? ' class="cbt-count-warning"' : ''}`;
      return `<div class="cbt-answer-card">
        <div class="cbt-answer-heading"><label for="answer-${html(field.id)}">${html(field.label)}</label>
          ${action('後で見直す', 'flag', `data-field="${html(field.id)}" aria-pressed="${flagged}" aria-label="${html(field.label)}を後で見直す"`)}</div>
        ${field.prompt ? `<p>${html(field.prompt)}</p>` : ''}
        ${answerControl(field, value)}
        <small id="count-${html(field.id)}"${fieldStatus}>${countLabel(field, value)}</small>
      </div>`;
    }).join('');
    const seconds = getRemainingSeconds(session);
    root.innerHTML = `<section class="cbt-exam" data-pane="${scrollMode}" style="--cbt-split:${divider}%">
      <div class="cbt-top">
        ${action('午後試験メニュー', 'menu')}
        <div class="cbt-exam-title"><h1 id="page-title" tabindex="-1">${html(rules.label)}</h1><p>${html(exam.title)} · ${session.deadline === null ? '時間制限なし' : '本番形式'}</p></div>
        ${seconds === null ? '' : `<div class="cbt-timer"><span>残り時間</span><strong id="cbt-time" role="timer">${clockText(seconds)}</strong></div>`}
        <div class="cbt-top-actions">${action('メモ', 'note')}${action('解答状況', 'status')}${action('提出する', 'submit', '', 'primary')}</div>
      </div>
      <div class="cbt-question-nav" aria-label="大問の切り替え">
        <div class="cbt-tabs">${tabs}</div>
        <div class="cbt-select"><span>提出する問題 <strong>${session.selected.length} / ${rules.required}問</strong></span>
          ${action(selected ? 'この問の選択を解除' : 'この問を選択', 'select', `aria-pressed="${selected}"`, selected ? 'outline' : 'primary')}</div>
      </div>
      <div class="cbt-mobile-tabs" aria-label="表示領域">
        ${action('問題文', 'pane', `data-pane-name="problem" aria-pressed="${scrollMode === 'problem'}"`)}
        ${action('解答欄', 'pane', `data-pane-name="answers" aria-pressed="${scrollMode === 'answers'}"`)}
      </div>
      <div class="cbt-split">
        <section class="cbt-problem" aria-labelledby="cbt-problem-title">
          <div class="cbt-toolbar" aria-label="問題文のマーカー">
            <span class="cbt-tool-label">マーカー</span><div class="cbt-marker-buttons">${markerButtons}</div>
            <label>太さ<select id="cbt-marker-width" aria-label="マーカーの太さ">
              ${[[2, '細'], [4, '中'], [8, '太']].map(([value, name]) => `<option value="${value}" ${width === value ? 'selected' : ''}>${name}</option>`).join('')}
            </select></label>
            ${action('この問のマークを消去', 'clear')}
            <label>拡大<select id="cbt-zoom" aria-label="問題文の拡大率">
              ${[85, 100, 115, 130, 150].map((value) => `<option value="${value}" ${zoom === value ? 'selected' : ''}>${value}%</option>`).join('')}
            </select></label>
          </div>
          <div class="cbt-paper-scroll" tabindex="0" aria-label="問題文">
            <div class="cbt-paper-frame">
              <div class="cbt-paper">
                <article class="cbt-paper-content">
                  <p class="cbt-paper-source">出典　IPA ${html(exam.title)} プロジェクトマネージャ試験 ${exam.section === 'b1' ? '午後Ⅰ' : '午後Ⅱ'} 問${question.number}</p>
                  <h2 id="cbt-problem-title">問${question.number}　${html(question.title)}</h2>
                  ${question.blocks.map(problemBlock).join('')}
                </article>
                <svg class="cbt-ink" data-tool="${tool}" width="${paperWidth}" aria-hidden="true"></svg>
              </div>
            </div>
          </div>
        </section>
        <div class="cbt-divider" tabindex="0" role="separator" aria-label="問題文と解答欄の幅" aria-orientation="vertical" aria-valuemin="35" aria-valuemax="72" aria-valuenow="${divider}"></div>
        <section class="cbt-answers" aria-label="解答欄">
          <header class="cbt-answers-head"><h2>解答欄</h2><span>${selected ? '提出対象' : 'この問は未選択'}</span></header>
          <div class="cbt-answers-scroll">${fieldCards}</div>
        </section>
      </div>
      <dialog class="cbt-dialog" id="cbt-dialog" aria-labelledby="cbt-dialog-title"></dialog>
    </section>`;
    setupPaper(question.id);
    setupDivider();
    const previous = positions.get(question.id);
    if (previous) {
      root.querySelector('.cbt-paper-scroll').scrollTop = previous.problem;
      root.querySelector('.cbt-answers-scroll').scrollTop = previous.answers;
    }
  }

  function setupPaper(questionId) {
    const frame = root.querySelector('.cbt-paper-frame');
    const paper = root.querySelector('.cbt-paper');
    const content = root.querySelector('.cbt-paper-content');
    const ink = root.querySelector('.cbt-ink');
    const scroll = root.querySelector('.cbt-paper-scroll');
    const drawings = state.session.marks[questionId] ??= [];

    function fit() {
      const scale = Math.max(.59, Math.min(1, (scroll.clientWidth - 22) / paperWidth)) * zoom / 100;
      const height = content.offsetHeight;
      frame.style.width = `${paperWidth * scale}px`;
      frame.style.height = `${height * scale}px`;
      paper.style.transform = `scale(${scale})`;
      ink.setAttribute('height', height);
      ink.setAttribute('viewBox', `0 0 ${paperWidth} ${height}`);
    }

    function draw(stroke) {
      const path = document.createElementNS(svgNamespace, 'path');
      path.setAttribute('d', pathData(stroke.points));
      path.setAttribute('stroke', markerColors[stroke.color]);
      path.setAttribute('stroke-width', markerWidths[stroke.width]);
      path.setAttribute('stroke-linejoin', 'round');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('fill', 'none');
      ink.append(path);
      return path;
    }

    function repaint() {
      ink.replaceChildren();
      drawings.forEach(draw);
    }

    function pointFrom(event) {
      const bounds = ink.getBoundingClientRect();
      const ratio = paperWidth / bounds.width;
      return {
        x: Math.round(Math.max(0, Math.min(paperWidth, (event.clientX - bounds.left) * ratio))),
        y: Math.round(Math.max(0, Math.min(content.offsetHeight, (event.clientY - bounds.top) * ratio))),
      };
    }

    function erase(point) {
      let changed = false;
      for (let index = drawings.length - 1; index >= 0; index -= 1) {
        const { points, width: strokeWidth } = drawings[index];
        if (points.some((end, position) => distanceToLine(point, points[position - 1] ?? end, end) < markerWidths[strokeWidth] / 2 + 8)) {
          drawings.splice(index, 1);
          changed = true;
        }
      }
      if (changed) {
        activeStroke.changed = true;
        repaint();
      }
    }

    ink.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || tool === 'pointer' || activeStroke || !canEdit()) return;
      event.preventDefault();
      const point = pointFrom(event);
      ink.setPointerCapture(event.pointerId);
      if (tool === 'erase') {
        activeStroke = { pointer: event.pointerId, changed: false };
        erase(point);
      } else {
        const stroke = { color: tool, width, points: [point] };
        activeStroke = { pointer: event.pointerId, stroke, path: draw(stroke) };
      }
    });

    function extendStroke(event) {
      if (!activeStroke || activeStroke.pointer !== event.pointerId) return;
      const point = pointFrom(event);
      if (!activeStroke.stroke) {
        erase(point);
        return;
      }
      const points = activeStroke.stroke.points;
      const last = points.at(-1);
      if (Math.hypot(point.x - last.x, point.y - last.y) < 2) return;
      points.push(point);
      activeStroke.path.setAttribute('d', pathData(points));
    }

    function completeStroke(event) {
      if (!activeStroke || activeStroke.pointer !== event.pointerId) return;
      const { stroke, changed } = activeStroke;
      activeStroke = null;
      if (stroke) drawings.push(stroke);
      if (stroke || changed) save();
    }

    ink.addEventListener('pointermove', extendStroke);
    ink.addEventListener('pointerup', (event) => {
      extendStroke(event);
      completeStroke(event);
    });
    ink.addEventListener('lostpointercapture', completeStroke);
    root.querySelector('#cbt-zoom').addEventListener('change', (event) => {
      const oldScale = zoom;
      const offset = scroll.scrollTop;
      zoom = Number(event.target.value);
      fit();
      scroll.scrollTop = offset * zoom / oldScale;
    });
    observer = new ResizeObserver(fit);
    observer.observe(scroll);
    observer.observe(content);
    fit();
    repaint();
  }

  function setupDivider() {
    const separator = root.querySelector('.cbt-divider');
    const split = root.querySelector('.cbt-split');
    const work = root.querySelector('.cbt-exam');
    function resize(value) {
      divider = Math.round(Math.min(72, Math.max(35, value)));
      work.style.setProperty('--cbt-split', `${divider}%`);
      separator.setAttribute('aria-valuenow', divider);
    }
    separator.addEventListener('pointerdown', (event) => {
      if (event.button === 0) separator.setPointerCapture(event.pointerId);
    });
    separator.addEventListener('pointermove', (event) => {
      if (!separator.hasPointerCapture(event.pointerId)) return;
      const bounds = split.getBoundingClientRect();
      resize((event.clientX - bounds.left) / bounds.width * 100);
    });
    separator.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      resize(divider + (event.key === 'ArrowLeft' ? -2 : 2));
    });
  }

  function canEdit() {
    if (!state.session || screen !== 'exam') return false;
    if (getRemainingSeconds(state.session) !== 0) return true;
    endExam('timeout');
    return false;
  }

  function tick() {
    if (!sessionExam()) return;
    const seconds = getRemainingSeconds(state.session);
    if (seconds === 0) {
      endExam('timeout', screen !== 'review');
      return;
    }
    const clock = root.querySelector('#cbt-time');
    if (clock && seconds !== null) {
      clock.textContent = clockText(seconds);
      clock.parentElement.classList.toggle('cbt-time-low', seconds <= 300);
    }
  }

  function endExam(reason, showResult = true) {
    const exam = sessionExam();
    if (!state.session || !exam) return;
    try {
      const result = submitAfternoonSession(state.session, exam, reason);
      state.results.unshift(result);
      state.session = null;
      save();
      if (showResult) {
        reviewedId = result.id;
        show('review');
      }
      if (reason === 'timeout') notify('時間になったため、選択済みの問題の解答を提出しました。');
    } catch (error) {
      notify(error.message, true);
    }
  }

  function showDialog(kind) {
    const dialog = root.querySelector('#cbt-dialog');
    const exam = sessionExam();
    const session = state.session;
    const checks = getAnswerChecks(session, exam);
    if (kind === 'note') {
      dialog.innerHTML = `<h2 id="cbt-dialog-title">メモ</h2><label class="sr-only" for="cbt-note">演習中のメモ</label>
        <textarea id="cbt-note" rows="8" placeholder="読み取った要点や論文の構成を書く">${html(session.note)}</textarea>
        <div class="cbt-dialog-actions">${action('閉じる', 'close-dialog')}</div>`;
    } else if (kind === 'submit') {
      const needed = SECTION_RULES[exam.section].required;
      if (session.selected.length !== needed) {
        notify(`提出する問題を${needed}問選択してください。`, true);
        return;
      }
      const blanks = checks.filter(({ blank }) => blank).length;
      const outsideLimits = checks.filter(({ blank, underLimit, overLimit }) => !blank && (underLimit || overLimit)).length;
      dialog.innerHTML = `<h2 id="cbt-dialog-title">答案を提出しますか？</h2>
        <p>選択した問題　${exam.questions.filter(({ id }) => session.selected.includes(id)).map(({ number }) => `問${number}`).join('・')}</p>
        <p>未解答の欄　${blanks}件</p>
        ${outsideLimits ? `<p>字数条件を満たしていない欄　${outsideLimits}件</p>` : ''}
        <div class="cbt-dialog-actions">${action('解答に戻る', 'close-dialog')}${action('提出して終了', 'finish', '', 'primary')}</div>`;
    } else if (kind === 'clear') {
      dialog.innerHTML = `<h2 id="cbt-dialog-title">この問題のマークを消去しますか？</h2>
        <p>表示している問題のマーカー線をすべて消します。</p>
        <div class="cbt-dialog-actions">${action('戻る', 'close-dialog')}${action('消去する', 'confirm-clear', '', 'primary')}</div>`;
    } else {
      const items = exam.questions.map((question) => `<li>
        <h3>問${question.number} <small>${session.selected.includes(question.id) ? '選択中' : '未選択'}</small></h3>
        <div class="cbt-check-links">${question.fields.map(({ id, label }) => {
          const answered = session.answers[question.id]?.[id]?.trim();
          const flag = session.flags[question.id]?.[id];
          return action(`${html(label)} · ${answered ? '入力済み' : '未解答'}${flag ? ' · 見直し' : ''}`, 'jump',
            `data-question="${html(question.id)}" data-field="${html(id)}"`);
        }).join('')}</div>
      </li>`).join('');
      dialog.innerHTML = `<h2 id="cbt-dialog-title">解答状況</h2><ol class="cbt-status-list">${items}</ol>
        <div class="cbt-dialog-actions">${action('閉じる', 'close-dialog')}</div>`;
    }
    dialog.showModal();
  }

  function renderHistory() {
    const records = state.results.map((result) => {
      const exam = examsById.get(result.examId);
      if (!exam) return '';
      const selected = exam.questions.filter(({ id }) => result.selected.includes(id)).map(({ number }) => `問${number}`).join('・');
      return `<li class="panel cbt-history-row"><div><strong>${html(SECTION_RULES[exam.section].label)} · ${html(exam.title)}</strong>
        <p>${dateFormat.format(result.submittedAt)} · ${selected || '選択なし'} · ${clockText(Math.floor((result.submittedAt - result.startedAt) / 1000))}</p></div>
        <span>${scoreText(result, exam)}</span>${action('答案を見る', 'review', `data-result="${html(result.id)}"`)}</li>`;
    }).filter(Boolean).join('');
    root.innerHTML = `${heading('午後試験の実績', '提出した答案と練習用の自己採点。')}
      <div class="cbt-menu-actions">${action('午後試験メニュー', 'menu')}</div>
      ${records ? `<ul class="cbt-history-list">${records}</ul>` : '<div class="panel loading"><p>答案を提出すると、ここから見直せます。</p></div>'}`;
  }

  function ratingControl(value, attributes, disabled = false) {
    const options = [[0, '× 不足'], [1, '△ 一部'], [2, '○ 十分']];
    return `<select ${attributes} ${disabled ? 'disabled' : ''}><option value="">未評価</option>
      ${options.map(([score, label]) => `<option value="${score}" ${value === score ? 'selected' : ''}>${label}</option>`).join('')}</select>`;
  }

  function renderReview() {
    const result = state.results.find(({ id }) => id === reviewedId);
    const exam = examsById.get(result?.examId);
    if (!exam) {
      show('history');
      return;
    }
    const elapsed = Math.floor((result.submittedAt - result.startedAt) / 1000);
    const checks = getAnswerChecks(result, exam);
    const isB1 = exam.section === 'b1';
    const questionCards = exam.questions.filter(({ id }) => result.selected.includes(id)).map((question) => {
      const fields = question.fields.map((field) => {
        const check = checks.find(({ questionId, fieldId }) => question.id === questionId && field.id === fieldId);
        const note = check.underLimit ? ' · 下限未満' : check.overLimit ? ' · 上限超過' : '';
        return `<div class="cbt-review-field">
          <h3>${html(field.label)}<small>${check.length}字${note}</small></h3>
          ${field.prompt ? `<p class="cbt-review-prompt">${html(field.prompt)}</p>` : ''}
          <div class="cbt-answered-text">${check.blank ? '<span>未解答</span>' : html(check.value)}</div>
          ${field.guide ? `<p class="cbt-guide"><strong>PM Masterの確認ポイント</strong> ${html(field.guide)}</p>` : ''}
          ${isB1 ? `<label class="cbt-rate">自己採点 ${ratingControl(check.blank ? 0 : result.grade.ratings[question.id]?.[field.id],
            `data-rating-field="${html(field.id)}" data-rating-question="${html(question.id)}"`, check.blank)}</label>` : ''}
        </div>`;
      }).join('');
      return `<section class="panel cbt-review-panel"><h2>問${question.number}　${html(question.title)}</h2>${fields}</section>`;
    }).join('');
    const criteria = !isB1 && result.selected.length ? `<section class="panel cbt-review-panel">
      <h2>論述の自己評価</h2><div class="cbt-criteria">${B2_CRITERIA.map(({ id, label }) => `<label>${html(label)}
        ${ratingControl(result.grade.ratings[id], `data-criterion="${html(id)}"`)}</label>`).join('')}</div></section>` : '';
    root.innerHTML = `${heading('提出した答案', `${html(SECTION_RULES[exam.section].label)} · ${html(exam.title)}`)}
      <div class="cbt-menu-actions">${action('午後試験メニュー', 'menu')}${action('午後試験の実績', 'history')}</div>
      <section class="panel cbt-review-panel cbt-review-summary">
        <div><span>練習用の自己採点</span><strong id="cbt-score">${scoreText(result, exam)}</strong></div>
        <p>所要時間 ${clockText(elapsed)} · ${result.reason === 'timeout' ? '時間終了' : '提出済み'}</p>
        <div class="cbt-source-links">
          <a href="${html(exam.paperUrl)}" target="_blank" rel="noopener">問題冊子（IPA）</a>
          <a href="${html(exam.answerUrl)}" target="_blank" rel="noopener">${isB1 ? '解答例' : '出題趣旨'}（IPA）</a>
          <a href="${html(exam.commentaryUrl)}" target="_blank" rel="noopener">採点講評（IPA）</a>
        </div>
      </section>
      ${questionCards || '<div class="panel cbt-review-panel">提出対象として選択した問題がありません。</div>'}
      ${criteria}
      <section class="panel cbt-review-panel"><label for="cbt-improvement">次回の改善点</label>
        <textarea id="cbt-improvement" rows="3" placeholder="解き直すときに意識すること">${html(result.grade.memo)}</textarea>
      </section>`;
  }

  function changeQuestion(id, fieldId) {
    rememberScroll();
    state.session.questionId = id;
    if (fieldId) scrollMode = 'answers';
    save();
    show('exam', false);
    if (fieldId) {
      const field = Array.from(root.querySelectorAll('[data-answer]')).find((input) => input.dataset.answer === fieldId);
      field?.focus();
    } else {
      root.querySelector('.cbt-tab[aria-current]')?.focus();
    }
  }

  async function startExam(section, mode) {
    if (preparing) return;
    const edition = editions.find(({ year }) => year === selectedYear);
    const exam = packs.get(edition?.paths[section]);
    if (!exam) return;
    if (sessionExam() && getRemainingSeconds(state.session) === 0) endExam('timeout', false);
    if (state.session && !window.confirm('途中の答案を閉じて、新しい演習を始めますか？')) return;

    preparing = true;
    show('menu', false);
    try {
      const images = new Set(exam.questions.flatMap(({ blocks }) => blocks
        .filter(({ type }) => type === 'image').map(({ src }) => src)));
      await Promise.all([...images].map(async (src) => {
        const response = await fetch(src, { signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        await response.blob();
      }));
      if (signal.aborted || screen !== 'menu') return;
      state.session = createAfternoonSession(exam, mode);
      positions.clear();
      tool = 'pointer';
      scrollMode = 'problem';
      save();
      show('exam');
    } catch {
      if (!signal.aborted) notify('問題ページを読み込めませんでした。オンラインの状態で、もう一度始めてください。', true);
    } finally {
      preparing = false;
      if (!signal.aborted && screen === 'menu') show('menu', false);
    }
  }

  root.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-cbt]');
    if (!button) return;
    const { cbt, section, mode, question, field, result, tool: nextTool, paneName } = button.dataset;
    if (cbt === 'menu') {
      rememberScroll();
      saveNow();
      show('menu');
    } else if (cbt === 'retry') {
      loadPacks();
    } else if (cbt === 'history') {
      saveNow();
      show('history');
    } else if (cbt === 'review') {
      reviewedId = result;
      show('review');
    } else if (cbt === 'start') {
      startExam(section, mode);
    } else if (cbt === 'resume') {
      if (getRemainingSeconds(state.session) === 0) endExam('timeout');
      else show('exam');
    } else if (cbt === 'close-dialog') {
      closeDialog(root);
    } else if (canEdit()) {
      const session = state.session;
      const exam = sessionExam();
      const current = currentQuestion(exam);
      if (cbt === 'question' || cbt === 'jump') {
        changeQuestion(question, field);
      } else if (cbt === 'select') {
        const index = session.selected.indexOf(current.id);
        if (index !== -1) session.selected.splice(index, 1);
        else if (session.selected.length < SECTION_RULES[exam.section].required) session.selected.push(current.id);
        else {
          notify('先に、選択済みの問題を1問解除してください。', true);
          return;
        }
        rememberScroll();
        save();
        show('exam', false);
        root.querySelector('[data-cbt="select"]')?.focus();
      } else if (cbt === 'tool') {
        tool = nextTool;
        root.querySelector('.cbt-ink').dataset.tool = tool;
        root.querySelectorAll('[data-tool]').forEach((control) => {
          if (control.matches('button')) control.setAttribute('aria-pressed', control === button);
        });
      } else if (cbt === 'clear') {
        if (session.marks[current.id]?.length) showDialog('clear');
        else notify('この問題にはマークがありません。');
      } else if (cbt === 'confirm-clear') {
        rememberScroll();
        session.marks[current.id] = [];
        save();
        show('exam', false);
        root.querySelector('[data-cbt="clear"]')?.focus();
      } else if (cbt === 'flag') {
        const flags = session.flags[current.id] ??= {};
        flags[field] = !flags[field];
        button.setAttribute('aria-pressed', flags[field]);
        save();
      } else if (cbt === 'pane') {
        scrollMode = paneName;
        root.querySelector('.cbt-exam').dataset.pane = scrollMode;
        root.querySelectorAll('[data-pane-name]').forEach((pane) => pane.setAttribute('aria-pressed', pane === button));
      } else if (cbt === 'finish') {
        endExam('manual');
      } else if (['note', 'status', 'submit'].includes(cbt)) {
        showDialog(cbt);
      }
    }
  }, { signal });

  function storeInput(event) {
    const input = event.target;
    if (input.id === 'cbt-improvement') {
      const result = state.results.find(({ id }) => id === reviewedId);
      if (!result) return;
      result.grade.memo = input.value;
      save(false);
    } else if (input.id === 'cbt-note' && canEdit()) {
      state.session.note = input.value;
      save(false);
    } else if (input.dataset.answer && !event.isComposing && canEdit()) {
      const question = currentQuestion();
      const field = question.fields.find(({ id }) => id === input.dataset.answer);
      const overflow = field.max ? countAnswerCharacters(input.value) - field.max : 0;
      if (overflow > 0 && input instanceof HTMLTextAreaElement) {
        const cursor = input.selectionEnd;
        const prefix = Array.from(input.value.slice(0, cursor));
        const suffix = input.value.slice(cursor);
        const shortened = prefix.slice(0, Math.max(0, prefix.length - overflow)).join('');
        input.value = shortened + suffix;
        input.setSelectionRange(shortened.length, shortened.length);
      }
      const answers = state.session.answers[question.id] ??= {};
      answers[field.id] = input.value;
      const count = root.querySelector(`#count-${CSS.escape(field.id)}`);
      count.textContent = countLabel(field, input.value);
      count.classList.toggle('cbt-count-warning', Boolean(field.min && countAnswerCharacters(input.value) < field.min));
      save(false);
    }
  }

  root.addEventListener('input', storeInput, { signal });
  root.addEventListener('compositionend', storeInput, { signal });
  root.addEventListener('change', (event) => {
    const input = event.target;
    const { ratingField, ratingQuestion, criterion } = input.dataset;
    if (input.id === 'cbt-edition') {
      selectedYear = Number(input.value);
      show('menu', false);
      root.querySelector('#cbt-edition')?.focus();
    } else if (input.id === 'cbt-marker-width') width = Number(input.value);
    else if (input.matches('select[data-answer]')) storeInput(event);
    else if (ratingField || criterion) {
      const result = state.results.find(({ id }) => id === reviewedId);
      if (!result) return;
      const ratings = ratingField ? (result.grade.ratings[ratingQuestion] ??= {}) : result.grade.ratings;
      const key = ratingField || criterion;
      if (input.value === '') delete ratings[key];
      else ratings[key] = Number(input.value);
      save();
      root.querySelector('#cbt-score').textContent = scoreText(result, examsById.get(result.examId));
    }
  }, { signal });

  async function loadPacks() {
    loading = true;
    if (screen === 'menu') show('menu', false);
    try {
      const response = await fetch(archiveFile, { signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const archive = await response.json();
      if (archive.version === 1 && Array.isArray(archive.editions) && archive.editions.length) {
        editions = archive.editions;
      }
    } catch {
      if (signal.aborted) return;
    }
    const files = editions.flatMap(({ paths }) => Object.entries(paths));
    await Promise.allSettled(files.map(async ([section, path]) => {
      if (packs.has(path)) return;
      const response = await fetch(path, { signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const exam = validateAfternoonExam(await response.json());
      if (exam.section !== section || signal.aborted) return;
      packs.set(path, exam);
      examsById.set(exam.id, exam);
    }));
    if (signal.aborted) return;
    loading = false;
    const draftEdition = editions.find(({ paths }) => Object.values(paths)
      .some((path) => packs.get(path)?.id === state.session?.examId && packs.has(path)));
    if (draftEdition) selectedYear = draftEdition.year;
    if (screen === 'menu') {
      if (sessionExam() && getRemainingSeconds(state.session) === 0) endExam('timeout');
      else show('menu', false);
    } else if (screen === 'history') show('history', false);
  }

  const timer = setInterval(tick, 300);
  window.addEventListener('storage', (event) => {
    if (event.key !== AFTERNOON_STORAGE_KEY && event.key !== null) return;
    const revision = storageRevision();
    if (revision !== savedRevision) useLatestRevision(revision, dirty);
  }, { signal });
  window.addEventListener('pagehide', saveNow, { signal });
  document.addEventListener('visibilitychange', tick, { signal });
  loadPacks();
  if (focus) root.querySelector('#page-title')?.focus();
  return () => {
    saveNow();
    events.abort();
    observer?.disconnect();
    clearInterval(timer);
    document.body.classList.remove('cbt-workspace');
  };
}
