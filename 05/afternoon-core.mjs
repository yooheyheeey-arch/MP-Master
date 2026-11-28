export const AFTERNOON_STORAGE_KEY = 'pm-master:afternoon:v1';

export const SECTION_RULES = {
  b1: { minutes: 90, required: 2, label: '科目B-1（旧・午後Ⅰ）' },
  b2: { minutes: 120, required: 1, label: '科目B-2（旧・午後Ⅱ）' },
};

export const B2_CRITERIA = [
  { id: 'requirements', label: '設問が求める項目を満たしている' },
  { id: 'reasoning', label: 'PMとしての判断とその根拠を説明している' },
  { id: 'actions', label: '実施した行動とその内容が具体的である' },
  { id: 'evaluation', label: '結果を示し、取組を評価している' },
  { id: 'consistency', label: 'プロジェクトの概要と設問ア〜ウに一貫性がある' },
];

const MODES = new Set(['exam', 'practice']);
const SUBMISSION_REASONS = new Set(['manual', 'timeout']);
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const MAX_RATING = 2;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isId(value) {
  return typeof value === 'string' && ID.test(value) && !Object.hasOwn(Object.prototype, value);
}

function isText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isLimit(value) {
  return Number.isInteger(value) && value >= 0;
}

function validField(field) {
  return isId(field?.id) && isText(field.label) && typeof field.prompt === 'string' &&
    (field.min == null || isLimit(field.min)) && (field.max == null || isLimit(field.max)) &&
    (field.min == null || field.max == null || field.min <= field.max) &&
    (field.guide == null || typeof field.guide === 'string') &&
    (field.choices == null || (Array.isArray(field.choices) && field.choices.length > 0 && field.choices.every(isText)));
}

function validBlock(block) {
  if (block?.type === 'text') return isText(block.text);
  return block?.type === 'image' && /^\.\/data\/[A-Za-z0-9/_-]+\.(png|webp)$/i.test(block.src) && isText(block.alt);
}

export function validateAfternoonExam(exam) {
  if (exam?.version !== 1 || !isId(exam.id) || !Object.hasOwn(SECTION_RULES, exam.section) ||
      !isText(exam.title) || !Array.isArray(exam.questions) ||
      exam.questions.length < SECTION_RULES[exam.section].required) {
    throw new Error('午後試験のセットを読み込めませんでした。');
  }

  const questionIds = new Set();
  for (const question of exam.questions) {
    if (!isId(question?.id) || questionIds.has(question.id) || !isText(question.title) ||
        !Array.isArray(question.blocks) || !question.blocks.length || !Array.from(question.blocks).every(validBlock) ||
        !Array.isArray(question.fields) || !question.fields.length || !Array.from(question.fields).every(validField) ||
        new Set(question.fields.map(({ id }) => id)).size !== question.fields.length) {
      throw new Error('午後試験の大問または解答欄の読み込みに失敗しました。');
    }
    questionIds.add(question.id);
  }
  return exam;
}

function isSession(session) {
  return isId(session?.id) && isId(session.examId) && Object.hasOwn(SECTION_RULES, session.section) &&
    MODES.has(session.mode) && Number.isFinite(session.startedAt) &&
    (session.mode === 'practice' ? session.deadline === null : (
      Number.isFinite(session.deadline) && session.deadline > session.startedAt
    )) && isId(session.questionId) && Array.isArray(session.selected) && session.selected.every(isId) &&
    new Set(session.selected).size === session.selected.length &&
    session.selected.length <= SECTION_RULES[session.section].required &&
    isRecord(session.answers) && Object.values(session.answers).every((answers) =>
      isRecord(answers) && Object.values(answers).every((answer) => typeof answer === 'string')) &&
    isRecord(session.flags) && isRecord(session.marks) && typeof session.note === 'string';
}

function isResult(result) {
  return isSession(result) && Number.isFinite(result.submittedAt) &&
    SUBMISSION_REASONS.has(result.reason) && isRecord(result.grade?.ratings) && typeof result.grade.memo === 'string';
}

export function loadAfternoonState(storage) {
  try {
    const saved = JSON.parse(storage.getItem(AFTERNOON_STORAGE_KEY));
    return {
      session: isSession(saved?.session) ? saved.session : null,
      results: Array.isArray(saved?.results) ? saved.results.filter(isResult) : [],
    };
  } catch {
    return { session: null, results: [] };
  }
}

export function saveAfternoonState(storage, state) {
  storage.setItem(AFTERNOON_STORAGE_KEY, JSON.stringify(state));
}

export function createAfternoonSession(exam, mode = 'exam', now = Date.now()) {
  const rule = SECTION_RULES[exam.section];
  if (!MODES.has(mode) || !Number.isFinite(now)) {
    throw new Error('午後試験の開始条件を確認してください。');
  }

  return {
    id: globalThis.crypto?.randomUUID?.() ?? `session-${now}-${Math.random().toString(36).slice(2)}`,
    examId: exam.id,
    section: exam.section,
    mode,
    startedAt: now,
    deadline: mode === 'exam' ? now + rule.minutes * 60_000 : null,
    questionId: exam.questions[0].id,
    selected: [],
    answers: {},
    flags: {},
    marks: {},
    note: '',
  };
}

export function submitAfternoonSession(session, exam, reason = 'manual', now = Date.now()) {
  const { required } = SECTION_RULES[exam.section];
  const questionIds = new Set(exam.questions.map(({ id }) => id));
  if (session.examId !== exam.id || session.section !== exam.section || !SUBMISSION_REASONS.has(reason) ||
      !Number.isFinite(now) || session.selected.some((id) => !questionIds.has(id)) ||
      new Set(session.selected).size !== session.selected.length || session.selected.length > required) {
    throw new Error('午後試験の提出内容を確認してください。');
  }
  if (reason === 'manual' && session.selected.length !== required) {
    throw new Error(`採点対象の大問を${required}問選択してから提出してください。`);
  }

  // Detach the submitted answers and annotations from the editable session.
  const snapshot = JSON.parse(JSON.stringify(session));
  const submittedAt = reason === 'timeout' && session.deadline !== null ? Math.min(now, session.deadline) : now;
  return { ...snapshot, submittedAt, reason, grade: { ratings: {}, memo: '' } };
}

export function getRemainingSeconds(session, now = Date.now()) {
  if (session?.deadline == null) return null;
  return Math.max(0, Math.ceil((session.deadline - now) / 1000));
}

export function countAnswerCharacters(value) {
  return Array.from(value.replace(/\r\n?/g, '\n')).length;
}

export function getAnswerChecks(sessionOrResult, exam) {
  const selected = new Set(sessionOrResult.selected);
  return exam.questions.filter(({ id }) => selected.has(id)).flatMap((question) =>
    question.fields.map((field) => {
      const value = sessionOrResult.answers[question.id]?.[field.id] ?? '';
      const length = countAnswerCharacters(value);
      return {
        questionId: question.id,
        fieldId: field.id,
        label: field.label,
        value,
        length,
        blank: value.trim().length === 0,
        overLimit: field.max != null && length > field.max,
        underLimit: field.min != null && length < field.min,
      };
    })
  );
}

function isRating(value) {
  return Number.isInteger(value) && value >= 0 && value <= MAX_RATING;
}

export function getSelfScore(result, exam) {
  const { ratings } = result.grade;
  if (exam.section === 'b2') {
    const scores = B2_CRITERIA.map(({ id }) => ratings[id]).filter(isRating);
    if (scores.length === 0) return null;
    return {
      earned: scores.reduce((sum, score) => sum + score, 0),
      max: B2_CRITERIA.length * MAX_RATING,
      graded: scores.length,
      total: B2_CRITERIA.length,
    };
  }

  const questions = exam.questions.filter(({ id }) => result.selected.includes(id));
  let score = 0;
  for (const question of questions) {
    let questionPoints = 0;
    for (const field of question.fields) {
      if (!result.answers[question.id]?.[field.id]?.trim()) continue;
      const rating = ratings[question.id]?.[field.id];
      if (!isRating(rating)) return null;
      questionPoints += rating;
    }
    score += questionPoints / (question.fields.length * MAX_RATING);
  }
  return Math.round((score * 100) / SECTION_RULES[exam.section].required);
}
