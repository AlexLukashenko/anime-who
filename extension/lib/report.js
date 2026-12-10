// «Сообщить о ложном баннере»: готовая форма issue на GitHub. Ничего не отправляется само —
// пользователь видит заполненную форму в новой вкладке и отправляет её сам.

export const ISSUES_URL = 'https://github.com/AlexLukashenko/anime-who/issues/new';

/** 75 → «1:15», 3725 → «1:02:05». */
export function fmtClock(x) {
  const s = Math.max(0, Math.floor(Number(x) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Реплика субтитров, с которой началось упоминание (время t — начало реплики). */
export function lineAt(events, t) {
  return events
    .filter((ev) => Math.abs(ev.start - t) < 0.011)
    .map((ev) => (ev.speakers?.length ? `（${ev.speakers.join('・')}）` : '') + ev.text)
    .join(' / ')
    .slice(0, 300);
}

/**
 * Ссылка на новый issue с данными упоминания.
 * r: { anime: { title, malId, episode }, character: { id, ru, jp }, kind: 'mention' | 'speaker',
 *      token, t (время субтитров), offset, line, subtitle: { name, custom }, site, player, version }
 */
export function falseBannerIssue(r) {
  const name = r.character.ru || r.character.jp || `#${r.character.id}`;
  const speaker = r.kind === 'speaker';
  const title = `Ложный баннер: ${name} — ${speaker ? 'метка говорящего' : `«${r.token || '?'}»`} (${r.anime.title}, ${r.anime.episode} серия)`;
  const offset = Number(r.offset) || 0;
  const body = [
    `**Аниме:** ${r.anime.title} — ${r.anime.episode} серия (MAL ${r.anime.malId})`,
    `**Персонаж:** ${[r.character.ru, r.character.jp].filter(Boolean).join(' / ')} — https://shikimori.io/characters/${r.character.id}`,
    speaker ? '**Баннер:** «говорит» (по метке говорящего в субтитрах)' : `**Слово в реплике:** ${r.token || '?'}`,
    r.line ? `**Реплика:** ${r.line}` : null,
    `**Время:** ${fmtClock(r.t + offset)} в видео (в субтитрах ${fmtClock(r.t)}, задержка ${offset >= 0 ? '+' : '−'}${Math.abs(offset).toFixed(1)} с)`,
    `**Субтитры:** ${r.subtitle?.custom ? 'свой файл' : 'Jimaku'} — ${r.subtitle?.name || '?'}`,
    `**Сайт и плеер:** ${[r.site, r.player].filter(Boolean).join(' · ') || '?'}`,
    `**Версия расширения:** ${r.version || '?'}`,
    '',
    '**Что не так:** <!-- например: это обычное слово, а не имя; это другой персонаж; баннер не в тот момент -->',
    '',
  ].filter((x) => x != null).join('\n');
  return `${ISSUES_URL}?${new URLSearchParams({ title, body })}`;
}
