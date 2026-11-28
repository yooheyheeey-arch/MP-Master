export const CATEGORIES = [
  { id: 'pm', label: 'プロジェクトマネジメント', icon: 'target' },
  { id: 'development', label: 'システム開発技術', icon: 'code' },
  { id: 'management', label: 'ソフトウェア開発管理技術', icon: 'layers' },
  { id: 'service', label: 'サービスマネジメント', icon: 'headphones' },
  { id: 'security', label: 'セキュリティ', icon: 'shield' },
  { id: 'planning', label: 'システム企画', icon: 'clipboard' },
  { id: 'legal', label: '法務', icon: 'scale' },
];

const CATEGORY_IDS = new Set(CATEGORIES.map(({ id }) => id));
const MODES = new Set(['random', 'category', 'review', 'archive-random', 'archive-year']);
export const STUDY_STORAGE_KEY = 'pm-master:study:v1';
const QUESTION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const DAY_MS = 86_400_000;

function isText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isChoice(value) {
  return Number.isInteger(value) && value >= 0 && value < 4;
}

export function validatePack(pack) {
  if (pack?.version !== 1 || !Array.isArray(pack.questions)) {
    throw new Error('version が 1 で、questions が配列のJSONを指定してください。');
  }

  const ids = new Set();
  return Array.from(pack.questions, (question, index) => {
    const location = `${index + 1}問目`;
    if (!isText(question?.id) || !QUESTION_ID.test(question.id.trim())) {
      throw new Error(`${location}のIDには、半角英数字と「.」「_」「-」を使用してください。先頭は英数字で、80文字以内です。`);
    }
    const id = question.id.trim();
    if (ids.has(id)) {
      throw new Error(`${location}のID「${id}」が重複しています。`);
    }
    ids.add(id);

    if (question.section !== 'am2' || !CATEGORY_IDS.has(question.category)) {
      throw new Error(`${location}の科目または分野が無効です。科目は am2 を指定してください。`);
    }
    if (!isText(question.prompt) || !isText(question.explanation)) {
      throw new Error(`${location}の問題文と解説を入力してください。`);
    }
    if (!Array.isArray(question.choices) || question.choices.length !== 4 || !Array.from(question.choices).every(isText)) {
      throw new Error(`${location}に4つの選択肢を入力してください。`);
    }
    const choices = question.choices.map((choice) => choice.trim());
    if (new Set(choices).size !== 4) {
      throw new Error(`${location}の選択肢には異なる内容を入力してください。`);
    }
    if (!isChoice(question.answer)) {
      throw new Error(`${location}の正解は 0〜3 の整数で指定してください。`);
    }
    if (question.source != null && typeof question.source !== 'string') {
      throw new Error(`${location}の出典には文字列を指定してください。`);
    }

    return {
      id,
      section: question.section,
      category: question.category,
      prompt: question.prompt.trim(),
      choices,
      answer: question.answer,
      explanation: question.explanation.trim(),
      source: question.source?.trim() || '追加問題',
    };
  });
}

function ipaPdf(value) {
  return typeof value === 'string' && /^https:\/\/www\.ipa\.go\.jp\/shiken\/mondai-kaiotu\/[\w/-]+\.pdf$/.test(value);
}

export function validateAm2Archive(archive) {
  if (archive?.version !== 1 || !Array.isArray(archive.editions) || !archive.editions.length) {
    throw new Error('午前Ⅱの過去問データの形式が無効です。');
  }
  const years = new Set();
  return archive.editions.map(({ year, label, sourceUrl, answerUrl, excluded = [], questions }) => {
    if (!Number.isInteger(year) || year < 2000 || year > 2099 || years.has(year) ||
        !isText(label) || !ipaPdf(sourceUrl) || !ipaPdf(answerUrl) || !Array.isArray(excluded) ||
        !Array.isArray(questions) || questions.length < 1 || questions.length + excluded.length !== 25) {
      throw new Error('午前Ⅱの年度データが無効です。');
    }
    years.add(year);
    const numbers = new Set();
    for (const entry of [...questions, ...excluded]) {
      if (!Number.isInteger(entry?.number) || entry.number < 1 || entry.number > 25 || numbers.has(entry.number)) {
        throw new Error(`${year}年度の問番号が無効です。`);
      }
      numbers.add(entry.number);
    }
    if (excluded.some(({ reason }) => !isText(reason))) throw new Error(`${year}年度の採点対象外の情報が無効です。`);
    const entries = validatePack({ version: 1, questions: questions.map((question) => ({ ...question, section: 'am2' })) });
    const imagePattern = new RegExp(`^\\./data/am2-archive/${year}-p[1-9]\\.webp$`);
    const normalized = entries.map((entry, index) => {
      const { number, page, paper } = questions[index];
      if (entry.id !== `ipa-am2-${year}-${String(number).padStart(2, '0')}` || !Number.isInteger(page) || page < 2 ||
          !paper || typeof paper.src !== 'string' || !imagePattern.test(paper.src) ||
          ![paper.x, paper.y, paper.width, paper.height, paper.atlasWidth, paper.atlasHeight].every(Number.isInteger) ||
          paper.x < 0 || paper.y < 0 || paper.width < 1 || paper.height < 1 ||
          paper.x + paper.width > paper.atlasWidth || paper.y + paper.height > paper.atlasHeight) {
        throw new Error(`${year}年度 問${number}の問題画像が無効です。`);
      }
      return { ...entry, year, number, page, paper, sourceUrl, answerUrl };
    });
    return { year, label, excluded, questions: normalized.sort((left, right) => left.number - right.number) };
  }).sort((left, right) => right.year - left.year);
}

export function mergeQuestions(current, incoming) {
  const byId = new Map(current.map((question) => [question.id, question]));
  for (const question of incoming) {
    const previous = byId.get(question.id);
    if (previous && (
      previous.section !== question.section ||
      previous.category !== question.category ||
      previous.prompt !== question.prompt ||
      previous.answer !== question.answer ||
      previous.explanation !== question.explanation ||
      previous.source !== question.source ||
      previous.choices.some((choice, index) => choice !== question.choices[index])
    )) {
      throw new Error(`ID「${question.id}」は異なる問題に使われています。追加する問題のIDを変更してください。`);
    }
    if (!previous) {
      byId.set(question.id, question);
    }
  }
  return [...byId.values()];
}

function isAttempt(attempt) {
  return typeof attempt?.questionId === 'string' && QUESTION_ID.test(attempt.questionId) &&
    isChoice(attempt.choice) && typeof attempt.correct === 'boolean' &&
    (typeof attempt.at === 'string' || typeof attempt.at === 'number') &&
    Number.isFinite(new Date(attempt.at).getTime());
}

function loadSession(session) {
  if (!MODES.has(session?.mode) || !Array.isArray(session.ids) || session.ids.length === 0 ||
      !session.ids.every((id) => typeof id === 'string' && QUESTION_ID.test(id)) ||
      !Number.isInteger(session.index) || session.index < 0 || session.index > session.ids.length ||
      (session.index === session.ids.length && !session.completed) ||
      (session.choice !== null && !isChoice(session.choice)) ||
      !Array.isArray(session.answers) || !session.answers.every(isAttempt) ||
      typeof session.completed !== 'boolean' ||
      (session.mode === 'category' && !CATEGORY_IDS.has(session.category)) ||
      (session.mode === 'archive-year' && !Number.isInteger(session.year))) {
    return null;
  }
  const { answers, choice, completed, ids, index } = session;
  if (new Set(ids).size !== ids.length ||
      (completed ? answers.length !== ids.length : answers.length < index || answers.length > index + 1) ||
      answers.some((attempt, position) => attempt.questionId !== ids[position]) ||
      (!completed && answers[index] && answers[index].choice !== choice)) {
    return null;
  }
  return session;
}

export function loadState(storage) {
  const state = { attempts: [], customQuestions: [], session: null };
  let saved;
  try {
    saved = JSON.parse(storage.getItem(STUDY_STORAGE_KEY));
  } catch {
    return state;
  }

  if (Array.isArray(saved?.attempts)) {
    state.attempts = saved.attempts.filter(isAttempt);
  }
  if (Array.isArray(saved?.customQuestions)) {
    try {
      state.customQuestions = validatePack({ version: 1, questions: saved.customQuestions });
    } catch {
      // Preserve the history and resume state if the question pack is malformed.
    }
  }
  state.session = loadSession(saved?.session);
  return state;
}

export function saveState(storage, state) {
  storage.setItem(STUDY_STORAGE_KEY, JSON.stringify(state));
}

function latestAttempts(attempts) {
  return new Map(attempts.map((attempt) => [attempt.questionId, attempt]));
}

export function selectQuestions(questions, attempts, { mode = 'random', category, size, year } = {}, random = Math.random) {
  const latest = mode === 'review' ? latestAttempts(attempts) : null;
  const selected = questions.filter((question) => {
    if (question.section !== 'am2') return false;
    if (mode === 'category') return question.category === category;
    if (mode === 'review') return latest.get(question.id)?.correct === false;
    if (mode === 'archive-random') return Number.isInteger(question.year);
    if (mode === 'archive-year') return question.year === year;
    return true;
  });

  if (mode === 'archive-year') return selected.sort((left, right) => left.number - right.number).slice(0, size);
  for (let index = selected.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [selected[index], selected[swapIndex]] = [selected[swapIndex], selected[index]];
  }
  return selected.slice(0, size);
}

function localDay(at) {
  const date = new Date(at);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
}

function percent(correct, answered) {
  return answered ? Math.round((correct * 100) / answered) : 0;
}

// Accuracy is based on all attempts. Unique correct counts use the latest answer per question.
export function getStats(questions, attempts, now = new Date()) {
  const categories = CATEGORIES.map((category) => ({
    ...category, total: 0, answered: 0, correct: 0, rate: 0, uniqueAnswered: 0, uniqueCorrect: 0,
  }));
  const categoryById = new Map(categories.map((category) => [category.id, category]));
  const categoryByQuestion = new Map();
  for (const question of questions) {
    const category = categoryById.get(question.category);
    if (question.section === 'am2' && category) {
      category.total += 1;
      categoryByQuestion.set(question.id, category);
    }
  }

  const history = attempts.filter((attempt) => categoryByQuestion.has(attempt.questionId));
  const latest = latestAttempts(history);
  const today = localDay(now);
  const activeDays = new Set();
  let correct = 0;
  let todayAnswered = 0;
  let uniqueCorrect = 0;
  for (const attempt of history) {
    const category = categoryByQuestion.get(attempt.questionId);
    category.answered += 1;
    if (attempt.correct) {
      correct += 1;
      category.correct += 1;
    }
    const day = localDay(attempt.at);
    if (Number.isFinite(day)) activeDays.add(day);
    if (day === today) todayAnswered += 1;
  }
  for (const [id, attempt] of latest) {
    const category = categoryByQuestion.get(id);
    category.uniqueAnswered += 1;
    if (attempt.correct) {
      uniqueCorrect += 1;
      category.uniqueCorrect += 1;
    }
  }
  for (const category of categories) {
    category.rate = percent(category.correct, category.answered);
  }

  let day = activeDays.has(today) ? today : today - 1;
  let streak = 0;
  while (activeDays.has(day)) {
    streak += 1;
    day -= 1;
  }

  return {
    answered: history.length,
    correct,
    accuracy: percent(correct, history.length),
    total: categoryByQuestion.size,
    uniqueAnswered: latest.size,
    uniqueCorrect,
    reviewCount: latest.size - uniqueCorrect,
    streak,
    todayAnswered,
    recent: history.slice(-10).reverse(),
    categories,
  };
}
