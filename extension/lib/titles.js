// Rutube: какое аниме и какая серия — из названия ролика. Ссылок на Shikimori/MAL там нет,
// а каналы пишут название по-разному:
//   «Блич - сезон 1 серия 72 / Bleach», «Наруто - 1 сезон 4 серия / Naruto»,
//   «Магическая битва 2 сезон  - 1 Серия  [OnWave]», «Хоримия 1 серия (аниме-сериал, 2021)»,
//   «Фрирен 2 сезон 9 серия | Sousou no Frieren 2nd Season».

const L = '\\p{L}';
const word = (s) => new RegExp(`(?<!${L})(?:${s})(?!${L})`, 'iu');

// «2 сезон», «2-й сезон», «1 серия 3 сезона» и «сезон 2»
const SEASON_BEFORE = new RegExp(`(?<!\\d)(\\d{1,2})\\s*(?:-?(?:ы?й|ой|я))?\\s*сезон(?:а|е)?(?!${L})`, 'iu');
const SEASON_AFTER = new RegExp(`(?<!${L})сезон(?:а|е)?\\s*№?\\s*(\\d{1,2})(?!\\d)`, 'iu');
// «12 серия», «1-я серия», «5 эпизод» и «серия 72», «episode 3», «ep. 3»
const EP_BEFORE = new RegExp(`(?<!\\d)(\\d{1,4})\\s*(?:-?(?:а?я|й))?\\s*(?:сери[яи]|эпизод)(?!${L})`, 'iu');
const EP_AFTER = new RegExp(`(?<!${L})(?:сери[яи]|эпизод|episode|ep\\.?)\\s*№?\\s*(\\d{1,4})(?!\\d)`, 'iu');
const SXEX = /(?<![\p{L}\d])s(\d{1,2})\s*e(\d{1,4})(?!\d)/iu;
// «1-4 серии» — сборник, а не серия
const EP_RANGE = new RegExp(`\\d+\\s*[-–]\\s*\\d+\\s*(?:сери|эпизод)`, 'iu');

// Обзоры, реакции, анонсы, клипы и прочее, что не серия
const NOT_EPISODE = word('обзор\\p{L}*|реакци\\p{L}*|reaction|анонс\\p{L}*|трейлер\\p{L}*|trailer|тизер\\p{L}*|teaser|amv|amw|edit|приколы|пересказ\\p{L}*|разбор\\p{L}*|дата выхода|опенинг|эндинг|opening|ending|ost|клип\\p{L}*|манг[аиу]|ранобэ|глав[аы]?|прохождение|летсплей|подкаст\\p{L}*|shorts');
const ANIME = /аниме|anime/iu;
// В квадратных скобках бывает студия озвучки, а бывает качество или пометка
const NOT_DUB = /^(?:\d+\s*k|[fu]?hd|uhd|\d{3,4}p|\d+\s*fps|финал\p{L}*|final|end|конец|новинка|new|премьера|рус\p{L}*|ru|sub|субтитры|озвучка|дубляж|\d+)$/iu;
// Части через «/» или «|», которые не название: «русская озвучка», «смотреть онлайн»
const NOT_TITLE = /озвуч|субтит|дубляж|смотреть|онлайн|русск|full\s*hd|\d{3,4}p/iu;

/** Убрать из части названия пометки: [4K], «название серии», (аниме-сериал, 2024), «смотреть онлайн». */
function cleanTitle(s) {
  return String(s || '')
    .replace(/\[[^\]]*\]|«[^»]*»|"[^"]*"|\([^)]*\)|【[^】]*】/gu, ' ')
    .replace(/смотреть( онлайн)?|онлайн|в хорошем качестве|бесплатно|все серии/giu, ' ')
    .replace(/^\s*(?:аниме(?:-сериал)?|anime)(?!\p{L})[\s:.-]*/iu, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:,.|/]+|[\s\-–—:,.|/]+$/gu, '')
    .trim();
}

/** Найти сезон и серию в части названия; индексы — где начинается первая пометка. */
function markers(part) {
  let s = part;
  let season = null;
  let at = Infinity;
  const sx = s.match(SXEX);
  if (sx) {
    return { season: Number(sx[1]), episode: Number(sx[2]), at: sx.index };
  }
  const sm = s.match(SEASON_BEFORE) || s.match(SEASON_AFTER);
  if (sm) {
    season = Number(sm[1]);
    at = sm.index;
    // Пометку сезона закрываем пробелами, чтобы «сезон 1 серия 72» не прочиталось как «1 серия»
    s = s.slice(0, sm.index) + ' '.repeat(sm[0].length) + s.slice(sm.index + sm[0].length);
  }
  const em = s.match(EP_BEFORE) || s.match(EP_AFTER);
  if (em) at = Math.min(at, em.index);
  return { season, episode: em ? Number(em[1]) : null, at };
}

/** Есть ли в названии уже свой сезон: «Фрирен 2», «2nd Season», «Overlord II». */
function hasSeason(title, season) {
  return /season|сезон/iu.test(title)
    || new RegExp(`(?<!\\d)${season}(?!\\d)`).test(title)
    || /(?<!\p{L})[IVX]{2,4}$/u.test(title);
}

/**
 * Разбор ролика Rutube: { title, category, tags[], channel }.
 * → { anime, episode, season, year, titles[] (что искать на Shikimori, по порядку), dub }.
 * anime — похоже ли на серию аниме: категория «Аниме» или слово «аниме» в названии/тегах,
 * номер серии есть, и это не обзор, реакция, анонс и т. п.
 */
export function parseVideoTitle({ title = '', category = '', tags = [], channel = '' } = {}) {
  const raw = String(title).replace(/\s+/g, ' ').trim();
  const parts = raw.split(/\s+(?:\/|\|{1,2})\s+/u).filter(Boolean);
  let season = null;
  let episode = null;
  const titles = [];
  for (const part of parts) {
    const m = markers(part);
    season ??= m.season;
    episode ??= m.episode;
    let t = Number.isFinite(m.at) ? part.slice(0, m.at) : part;
    if (!cleanTitle(t) && Number.isFinite(m.at)) t = part.slice(m.at).replace(SEASON_BEFORE, ' ').replace(SEASON_AFTER, ' ').replace(EP_BEFORE, ' ').replace(EP_AFTER, ' ');
    t = cleanTitle(t);
    if (t.length >= 2 && !NOT_TITLE.test(t) && !NOT_EPISODE.test(t)) titles.push(t);
  }
  // Сезон дописываем к названию, если его там нет: «Магическая битва» + 2 → «Магическая битва 2».
  // Без сезона не ищем вовсе: точное совпадение «Магическая битва» перебило бы второй сезон.
  const queries = [...new Set(titles.map((t) => (season > 1 && !hasSeason(t, season) ? `${t} ${season}` : t)))];
  const yearM = raw.match(/\((?:[^()]*?[,\s])?((?:19|20)\d{2})\)/u);
  const tagDub = [...raw.matchAll(/\[([^\]]+)\]/gu)].map((x) => x[1].trim()).find((x) => x && !NOT_DUB.test(x));
  const textDub = raw.match(/озвучк[аеи]\s*:?\s*(\p{L}[\p{L}\p{N}.&-]*(?:\s[A-Z][\p{L}\p{N}.&-]*)?)/u)?.[1];
  const animeText = /^аниме$/iu.test(String(category).trim())
    || ANIME.test(raw)
    || (tags || []).some((x) => ANIME.test(String(x)));
  const single = episode != null && episode > 0 && !EP_RANGE.test(raw);
  return {
    anime: animeText && single && !NOT_EPISODE.test(raw) && queries.length > 0,
    episode: single ? episode : null,
    season,
    year: yearM ? Number(yearM[1]) : null,
    titles: queries,
    dub: tagDub || textDub || String(channel || '').trim(),
  };
}
