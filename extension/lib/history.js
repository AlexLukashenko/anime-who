// Давно ли персонажа не было: по прошлым сериям сезона — называли ли его и говорил ли он сам (метки говорящих).

/** «Давно» по умолчанию — не было в стольких сериях подряд перед текущей (настройка forgetEpisodes). */
export const FORGET_DEFAULT = 3;
export const FORGET_MAX = 30;
/** Без режима «без спойлеров» проверяем столько прошлых серий (меньше запросов к Jimaku). */
export const RECENCY_WINDOW = 12;

/** Число серий из настройки: целое от 1 до FORGET_MAX. */
export function forgetGap(v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(FORGET_MAX, n) : FORGET_DEFAULT;
}

/**
 * Когда персонажи были в прошлых сериях.
 * seen — Map: номер прошлой серии → ID тех, кого в ней называли или кто сам говорил
 * (только серии, где субтитры нашлись). Смотрим непрерывный ряд таких серий перед текущей:
 * за пропуском (нет субтитров) не заглядываем, чтобы не утверждать того, чего не знаем.
 * prevIds — ID персонажей прошлых сезонов. gap — сколько серий подряд без персонажа считать «давно».
 * Результат: id → { kind: 'recent', ep } — был недавно, в серии ep;
 *   { kind: 'last', ep } — давно: последний раз был в серии ep;
 *   { kind: 'none', n } — не было ни в одной из n последних серий (сезон проверен не весь);
 *   { kind: 'season' } — в этом сезоне не было, но был в прошлых;
 *   { kind: 'new' } — не было нигде.
 * Про кого судить нельзя (мало проверенных серий), в результате нет.
 */
export function recencyNotes(seen, episode, ids, prevIds = new Set(), gap = FORGET_DEFAULT) {
  const run = [];
  for (let ep = episode - 1; ep >= 1 && seen.has(ep); ep--) run.push(ep);
  if (!run.length) return {};
  const last = new Map();
  for (const ep of run) for (const id of seen.get(ep) || []) if (!last.has(id)) last.set(id, ep);
  const whole = run.length === episode - 1;
  const out = {};
  for (const id of ids) {
    const ep = last.get(id);
    if (ep != null) out[id] = { kind: episode - ep > gap ? 'last' : 'recent', ep };
    else if (whole) out[id] = { kind: prevIds.has(id) ? 'season' : 'new' };
    else if (run.length >= gap) out[id] = { kind: 'none', n: run.length };
  }
  return out;
}

function plural(n, [one, few, many]) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/** Текст пометки для баннера и карточки; у «недавно» текста нет. */
export function recencyText(note) {
  if (!note) return '';
  if (note.kind === 'last') return `впервые с ${note.ep} серии`;
  if (note.kind === 'none') return `впервые за ${note.n} ${plural(note.n, ['серию', 'серии', 'серий'])}`;
  if (note.kind === 'season') return 'впервые в этом сезоне';
  if (note.kind === 'new') return 'новый персонаж';
  return '';
}
