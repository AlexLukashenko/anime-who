import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSubtitle, cleanText, speechIntervals } from '../extension/lib/subs.js';
import { buildMatcher, matchText, findMentions, romajiKey, learnSpeakerNames, hangulToKatakana, romajiToKatakana } from '../extension/lib/names.js';
import { episodeNumberFromName, pickCandidates, subtitleLabel } from '../extension/lib/episodes.js';
import { relatedCharacters, stripSpoilers } from '../extension/lib/desc.js';
import { pickPrune } from '../extension/lib/cache.js';
import { matchAnilist, titleVariants, pickSearchHit } from '../extension/lib/match.js';
import { SyncEstimator, OffsetTracker } from '../extension/lib/sync.js';
import { recencyNotes, recencyText, forgetGap } from '../extension/lib/history.js';
import { falseBannerIssue, lineAt, fmtClock, ISSUES_URL } from '../extension/lib/report.js';
import { parseVideoTitle } from '../extension/lib/titles.js';

// Синтетические строки в формате японских [cc]-субтитров: метки говорящих, фуригана, ремарки, музыка
const CC_SRT = `1\r\n00:00:04,504 --> 00:00:08,883\r\n{\\an8}（風の音）\r\n（鳥の声）\r\n\r\n2\r\n00:00:20,645 --> 00:00:23,732\r\n（商人）はい… はい\r\n\r\n3\r\n00:01:03,980 --> 00:01:05,982\r\n{\\an8}♪～\r\n\r\n4\r\n00:02:39,826 --> 00:02:41,619\r\n（高順(ガオシュン)）薬草(やくそう)… ですか\r\n\r\n5\r\n00:02:41,703 --> 00:02:42,787\r\n（壬氏(ジンシ)）そうだ\r\n\r\n6\r\n00:02:43,288 --> 00:02:46,249\r\n市場(いちば)で買った箱に\r\n入っていたものだ\r\n\r\n7\r\n00:02:50,000 --> 00:02:52,000\r\n猫猫に聞いてみよう 壬氏様\r\n\r\n`;

const ASS = `[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:03.10,0:00:05.61,Default,,0000,0000,0000,,{\\pos(332,377)\\fscx50}（\nDialogue: 0,0:00:03.10,0:00:05.61,Default,,0000,0000,0000,,{\\pos(352,377)}激しい風の音\nDialogue: 0,0:00:03.10,0:00:05.61,Default,,0000,0000,0000,,{\\pos(592,377)\\fscx50}）\nDialogue: 0,0:00:10.00,0:00:12.50,Default,,0,0,0,,猫猫、こっちだ\\N早く\nDialogue: 0,0:00:13.00,0:00:14.00,OP_Romaji,,0,0,0,,{\\k20}ma{\\k20}o\nDialogue: 0,0:00:15.00,0:00:16.00,Default,,0,0,0,,{\\p1}m 0 0 l 10 10{\\p0}\n`;

const CHARACTERS = [
  { id: 155904, name: 'Maomao', russian: 'Маомао', japanese: '猫猫', synonyms: ['Xiaomao'], altNames: ['小猫'] },
  { id: 156096, name: 'Renshi', russian: 'Жэньши', japanese: '壬氏', synonyms: ['Jinshi '] },
  { id: 178876, name: 'Gaoshun', russian: 'Гаошунь', japanese: '高順', synonyms: ['Gaoshun '] },
  { id: 178877, name: 'Ah-Duo', russian: 'Адо', japanese: '阿多', synonyms: ['Ah-Duo '] },
  { id: 1, name: 'Tanjirou Kamado', russian: 'Тандзиро Камадо', japanese: '竈門 炭治郎' },
  { id: 2, name: 'Nezuko Kamado', russian: 'Нэдзуко Камадо', japanese: '竈門 禰豆子' },
  { id: 3, name: 'Noelle Silva', russian: 'Ноэль Сильва', japanese: 'ノエル・シルヴァ' },
  { id: 4, name: 'Mikasa Ackerman', russian: 'Микаса Аккерман', japanese: 'ミカサ・アッカーマン' },
  { id: 5, name: 'Rishu', russian: 'Лишу', japanese: '里樹妃' },
];

test('SRT: метки говорящих, фуригана, ремарки, музыка', () => {
  const { format, events } = parseSubtitle(CC_SRT, 'x.ja[cc].srt');
  assert.equal(format, 'srt');
  assert.equal(events.length, 7);
  assert.equal(events[0].speech, false); // только звуки
  assert.deepEqual(events[1].speakers, ['商人']);
  assert.equal(events[1].speech, true);
  assert.equal(events[2].speech, false); // ♪
  assert.deepEqual(events[3].speakers, ['高順']);
  assert.equal(events[3].text, '薬草… ですか');
  assert.equal(events[5].text, '市場で買った箱に 入っていたものだ');
  assert.equal(events[3].start, 159.826);
});

test('ASS: склейка фрагментов ТВ-записи, теги, OP и графика отбрасываются', () => {
  const { format, events } = parseSubtitle(ASS, 'x.ass');
  assert.equal(format, 'ass');
  assert.equal(events.length, 2);
  assert.equal(events[0].speech, false); // «（激しい風の音）» склеилось и ушло как ремарка
  assert.equal(events[1].text, '猫猫、こっちだ 早く');
});

test('cleanText: ремарка в начале без реплики — не говорящий', () => {
  assert.deepEqual(cleanText('（笑い声）').speakers, []);
  assert.deepEqual(cleanText('(マオマオ)はい').speakers, ['マオマオ']);
});

test('speechIntervals склеивает близкие реплики', () => {
  const iv = speechIntervals([
    { start: 1, end: 2, speech: true }, { start: 2.1, end: 3, speech: true },
    { start: 5, end: 6, speech: true }, { start: 7, end: 8, speech: false },
  ]);
  assert.deepEqual(iv, [[1, 3], [5, 6]]);
});

test('Имена: японские, с титулом, фамилия у двоих — не используется', () => {
  const m = buildMatcher(CHARACTERS);
  assert.deepEqual(matchText(m, '猫猫に聞いてみよう 壬氏様').map((x) => x.id).sort(), [155904, 156096]);
  assert.deepEqual(matchText(m, '炭治郎！').map((x) => x.id), [1]);
  assert.deepEqual(matchText(m, '竈門さん'), []); // фамилия общая у брата и сестры
  assert.deepEqual(matchText(m, '里樹様が').map((x) => x.id), [5]); // 里樹妃 → 里樹
  assert.deepEqual(matchText(m, 'ノエルが来た').map((x) => x.id), [3]);
  assert.deepEqual(matchText(m, 'ノエルヴァ'), []); // катакана внутри другого слова
  assert.deepEqual(matchText(m, '小猫').map((x) => x.id), [155904]); // альт. имя из AniList
});

test('Имена: латиница и кириллица с падежами', () => {
  const m = buildMatcher(CHARACTERS);
  assert.deepEqual(matchText(m, 'Where is Maomao?').map((x) => x.id), [155904]);
  assert.deepEqual(matchText(m, 'Ah Duo said').map((x) => x.id), [178877]);
  assert.deepEqual(matchText(m, 'Позови Микасу и Тандзиро').map((x) => x.id).sort(), [1, 4]);
  assert.deepEqual(matchText(m, 'Микасой'), [{ id: 4, token: 'Микасой' }]);
  assert.deepEqual(matchText(m, 'микроскоп'), []);
});

test('findMentions: упоминания и говорящие', () => {
  const m = buildMatcher(CHARACTERS);
  const { events } = parseSubtitle(CC_SRT, 'x.srt');
  const { mentions, speakers } = findMentions(events, m);
  assert.deepEqual(mentions.map((x) => x.id).sort(), [155904, 156096]);
  assert.deepEqual(speakers.map((x) => x.id), [178876, 156096]);
  // «猫猫に聞いてみよう 壬氏様»: Жэньши сам говорил две реплики назад — он в разговоре, Маомао — нет
  const talk = Object.fromEntries(mentions.map((x) => [x.id, !!x.talk]));
  assert.deepEqual(talk, { 155904: false, 156096: true });
});

test('findMentions: talk — упомянутый сам говорит в ближайших репликах', () => {
  const m = buildMatcher(CHARACTERS);
  let t = 0;
  const line = (text, speakers = [], { gap = 1, speech = true } = {}) => {
    t += gap;
    const ev = { start: t, end: t + 2, text, speakers, speech };
    t += 2;
    return ev;
  };
  const talkOf = (events) => findMentions(events, m).mentions.map((x) => [x.id, !!x.talk]);

  // Говорит после упоминания: «壬氏様» → «（壬氏）なんだ»
  assert.deepEqual(talkOf([line('壬氏様'), line('なんだ', ['壬氏'])]), [[156096, true]]);
  // Сам себя называет в той же реплике
  assert.deepEqual(talkOf([line('壬氏が来た', ['壬氏'])]), [[156096, true]]);
  // Говорил 4 реплики назад — ещё в разговоре; 5 — уже нет
  const near = (n) => [line('はい', ['猫猫']), ...Array.from({ length: n - 1 }, () => line('ええ')), line('猫猫は？')];
  assert.deepEqual(talkOf(near(4)), [[155904, true]]);
  assert.deepEqual(talkOf(near(5)), [[155904, false]]);
  // Песня между репликами не считается репликой
  assert.deepEqual(talkOf([line('はい', ['猫猫']), line('♪～', [], { speech: false }), line('ええ'), line('ああ'), line('そう'), line('猫猫は？')]), [[155904, true]]);
  // Длинная пауза — другая сцена
  assert.deepEqual(talkOf([line('はい', ['猫猫']), line('猫猫は？', [], { gap: 30 })]), [[155904, false]]);
  // Говорит кто-то другой
  assert.deepEqual(talkOf([line('はい', ['高順']), line('猫猫は？')]), [[155904, false]]);
});

test('romajiKey сопоставляет варианты', () => {
  assert.equal(romajiKey('Ah-Duo'), romajiKey('Ah Duo'));
});

test('Номер серии из имени файла', () => {
  const cases = {
    '[NanakoRaws] Kusuriya no Hitorigoto S3 - 01 (CTV TV 1080p HEVC AAC).ass': 1,
    '[Nekomoe kissaten&LoliHouse] Kusuriya no Hitorigoto - 49 [WebRip 1080p HEVC-10bit AAC ASSx2][JPN].ass': 49,
    '[shincaps] Kusuriya no Hitorigoto 3rd Season - 02 (AT-X 1440x1080 MPEG2 AAC).srt': 2,
    '薬屋のひとりごと.S03E01.第49話.蝗（いなご）.WEBRip.Amazon.ja-jp[sdh].srt': 1,
    '薬屋のひとりごと.S03E49.蝗.WEBRip.Netflix.ja[cc].srt': 49,
    'Show.EP07.ja.srt': 7,
    '[Group] Show [05][1080p].ass': 5,
  };
  for (const [name, n] of Object.entries(cases)) assert.equal(episodeNumberFromName(name), n, name);
});

test('Выбор файла: сквозная нумерация и приоритеты', () => {
  const names = [
    '[NanakoRaws] Kusuriya no Hitorigoto S3 - 01 (CTV TV 1080p HEVC AAC).ass',
    '[NanakoRaws] Kusuriya no Hitorigoto S3 - 01 (CTV TV 1080p HEVC AAC).srt',
    '[NanakoRaws] Kusuriya no Hitorigoto S3 - 02 (CTV TV 1080p HEVC AAC).srt',
    '[NanakoRaws] Kusuriya no Hitorigoto S3 - 06 (CTV TV 1080p HEVC AAC).sup',
    '[Nekomoe kissaten&LoliHouse] Kusuriya no Hitorigoto - 49 [WebRip 1080p HEVC-10bit AAC ASSx2][CHS, JPN].ass',
    '[Nekomoe kissaten&LoliHouse] Kusuriya no Hitorigoto - 49 [WebRip 1080p HEVC-10bit AAC ASSx2][JPN].ass',
    '[Nekomoe kissaten&LoliHouse] Kusuriya no Hitorigoto - 50 [WebRip 1080p HEVC-10bit AAC ASSx2][JPN].ass',
    '薬屋のひとりごと.S03E49.蝗.WEBRip.Netflix.ja[cc].srt',
    '薬屋のひとりごと.S03E50.何か.WEBRip.Netflix.ja[cc].srt',
    '薬屋のひとりごと.S03E01.第49話.蝗（いなご）.WEBRip.Amazon.ja-jp[sdh].srt',
  ].map((name) => ({ name, url: `/dl/${encodeURIComponent(name)}`, size: 20000 }));
  const c1 = pickCandidates(names, 1, 12);
  const top = c1.map((c) => c.name);
  assert.ok(top[0].includes('Netflix') || top[0].includes('Amazon'), top[0]);
  assert.ok(top.includes(names[5].name));
  assert.ok(!top.some((n) => n.endsWith('.sup')));
  assert.ok(!top.some((n) => n.includes('S3 - 02') || n.includes('E50')));
  assert.equal(c1[c1.length - 1].name, names[4].name); // двуязычный — в конце
  const c2 = pickCandidates(names, 2, 12).map((c) => c.name);
  assert.ok(c2.some((n) => n.includes('E50')));
  assert.ok(c2.some((n) => n.includes('- 50')));
});

test('Синхронизация: находит сдвиг по зашумлённой маске речи', () => {
  // Субтитры: реплики случайной длины
  let t = 5;
  const iv = [];
  let seed = 42;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
  while (t < 1400) {
    const len = 0.8 + rnd() * 3;
    iv.push([t, t + len]);
    t += len + 0.3 + rnd() * (rnd() < 0.1 ? 20 : 3);
  }
  const trueOffset = 23.4;
  const est = new SyncEstimator(iv);
  // Шум: отрезки «ложной речи» (музыка, эффекты) и пропуски, 120 с просмотра
  const noise = [];
  for (let x = 300; x < 430; x += 2 + rnd() * 8) noise.push([x, x + 0.3 + rnd() * 2, rnd() < 0.6]);
  for (let v = 300; v < 420; v += 0.032) {
    const s = v - trueOffset;
    let speech = iv.some(([a, b]) => s >= a - 0.1 && s <= b + 0.5);
    const seg = noise.find(([a, b]) => v >= a && v <= b);
    if (seg) speech = seg[2];
    est.addFrame(v, speech ? 0.6 + rnd() * 0.4 : rnd() * 0.4);
  }
  const r = est.estimate();
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(Math.abs(r.offset - trueOffset) <= 0.5, JSON.stringify(r));
});

test('Синхронизация: без речи — не уверена', () => {
  const est = new SyncEstimator([[10, 12], [20, 25]]);
  for (let v = 0; v < 100; v += 0.032) est.addFrame(v, 0.1);
  assert.equal(est.estimate().ok, false);
});

test('OffsetTracker: фиксация после подтверждения, скачок — тоже', () => {
  const tr = new OffsetTracker(15); // сохранённый сдвиг с прошлой серии
  assert.equal(tr.push({ ok: true, offset: 20 }), null);
  assert.equal(tr.push({ ok: true, offset: 20.3 }), 20.3);
  assert.equal(tr.push({ ok: true, offset: 20.6 }), 20.6); // уточнение
  assert.equal(tr.push({ ok: true, offset: 50 }), null); // скачок
  assert.equal(tr.push({ ok: true, offset: 50.2 }), 50.2);
  assert.equal(tr.push({ ok: false }), null);
  const tr2 = new OffsetTracker();
  assert.equal(tr2.push({ ok: true, strong: true, offset: 7 }), 7);
});

test('Имена с титулами и суффиксами, два варианта имени, нарицательные «имена»', () => {
  const chars = [
    { id: 1, name: 'Renshi', russian: 'Жэньши', japanese: '壬氏' },
    { id: 2, name: 'Xiangyu', russian: 'Сянъюй', japanese: '響迂 / 趙迂' },
    { id: 3, name: 'Meimei', russian: 'Мэймэй', japanese: '梅梅' },
    { id: 4, name: 'Owner', russian: 'Владелец', japanese: 'お館さん' },
    { id: 5, name: 'Son-in-law', russian: 'Зять Юйюаня', japanese: '旦那' },
    { id: 6, name: 'Eldest son', russian: 'Старший сын', japanese: '長男' },
    { id: 7, name: 'Yuyuan sister', russian: 'Сестра Юйюаня', japanese: '虞淵妹' },
    { id: 8, name: 'Yuyuan', russian: 'Юйюань', japanese: '虞淵' },
  ];
  const m = buildMatcher(chars);
  const ids = (s) => matchText(m, s).map((x) => x.id).sort();
  assert.deepEqual(ids('それは 壬氏殿の命令だ'), [1]);
  assert.deepEqual(ids('趙迂は どこへ行った'), [2]);
  assert.deepEqual(ids('こんにちは 梅梅姐ちゃん'), [3]);
  assert.deepEqual(ids('明日 お館さんに会う'), [4]);
  assert.deepEqual(ids('旦那、長男はどこだ'), []);
  assert.deepEqual(ids('虞淵妹が来た'), [7]);
  assert.deepEqual(ids('虞淵が来た'), [8]);
});

import { cleanDescription } from '../extension/lib/desc.js';

test('Описание: убираем спойлеры и BBCode, обрезаем по предложению', () => {
  const raw = 'Лекарь при дворе [character=178866]императора[/character], служит ему много лет. Знает все травы.\r\n[spoiler=спойлер]На самом деле он шпион.[/spoiler] Любит чай.';
  assert.equal(cleanDescription(raw), 'Лекарь при дворе императора, служит ему много лет. Знает все травы. Любит чай.');
  assert.equal(cleanDescription('Выведший [character=155904 маомао] на чистую воду.'), 'Выведший Маомао на чистую воду.');
  assert.equal(cleanDescription('Текст. [spoiler]незакрытый спойлер до конца'), 'Текст.');
  const long = cleanDescription(`${'Первое предложение довольно длинное и подробное, с деталями. '.repeat(3)}Второе.`, 120);
  assert.ok(long.length <= 120 && long.endsWith('.'), long);
  assert.equal(cleanDescription(null), '');
});

import { parseAnimeRef } from '../extension/lib/refs.js';

test('Ручной выбор аниме: ссылки и ID', () => {
  assert.equal(parseAnimeRef('https://shikimori.io/animes/z61987-kusuriya-no-hitorigoto-3rd-season'), 61987);
  assert.equal(parseAnimeRef('https://shikimori.one/animes/52991-sousou-no-frieren'), 52991);
  assert.equal(parseAnimeRef('https://myanimelist.net/anime/61987/Kusuriya'), 61987);
  assert.equal(parseAnimeRef(' 61987 '), 61987);
  assert.equal(parseAnimeRef('Монолог фармацевта'), null);
  assert.equal(parseAnimeRef(''), null);
});

test('Короткая подпись файла субтитров', () => {
  assert.equal(subtitleLabel('薬屋のひとりごと.S03E01.第49話.蝗（いなご）.WEBRip.Amazon.ja-jp[sdh].srt'), 'Amazon WEBRip');
  assert.equal(subtitleLabel('薬屋のひとりごと.S03E49.蝗.WEBRip.Netflix.ja[cc].srt'), 'Netflix WEBRip');
  assert.equal(subtitleLabel('[Nekomoe kissaten&LoliHouse] Kusuriya no Hitorigoto - 49 [WebRip 1080p HEVC-10bit AAC ASSx2][JPN].ass'), 'Nekomoe kissaten&LoliHouse · WEBRip');
  assert.equal(subtitleLabel('[shincaps] Kusuriya no Hitorigoto 3rd Season - 01 (AT-X 1440x1080 MPEG2 AAC).srt'), 'AT-X');
  assert.equal(subtitleLabel('episode01.ass'), 'ASS');
});

test('Связанные персонажи из описания — без спойлеров и повторов', () => {
  const raw = 'Служит при дворе. Разоблачил [character=155904 маомао]. Друг [character=178876]Гаошуня[/character] и снова [character=155904 маомао]. [spoiler]Брат [character=178866 император][/spoiler]';
  assert.deepEqual(relatedCharacters(raw), [{ id: 155904, name: 'Маомао' }, { id: 178876, name: 'Гаошуня' }]);
  assert.ok(!stripSpoilers(raw).includes('178866'));
});

test('Уборка кеша: старое, переполнение, пользовательские данные не трогаем', () => {
  const DAY = 864e5;
  const now = 100 * DAY;
  const big = 'x'.repeat(1000);
  const all = {
    'jimaku:index': { at: now - 5 * DAY, value: [] }, // старше 3 дней
    'ep:1:1:u': { at: now - 10 * DAY, value: big },
    'ep:1:2:u': { at: now - 1 * DAY, value: big },
    'shiki3:1': { at: now - 2 * DAY, value: {} },
    'off:1:1:anilibria': { at: now - 400 * DAY, value: 3 }, // задержка — пользовательская
    'muted:1': [5],
    'subCustom:1:1': { at: now - 400 * DAY, value: big },
  };
  assert.deepEqual(pickPrune(all, now), ['jimaku:index']);
  // Лимит меньше размера: сначала уходят самые старые записи кеша
  const removed = pickPrune(all, now, { maxBytes: 2500 });
  assert.ok(removed.includes('jimaku:index') && removed.includes('ep:1:1:u'));
  assert.ok(!removed.some((k) => /^(off|muted|subCustom):/.test(k)));
});

test('Персонажи прошлых сезонов не отнимают имена у текущего сезона', () => {
  const m = buildMatcher([
    { id: 1, name: 'Maomao', russian: 'Маомао', japanese: '猫猫' },
    { id: 2, name: 'Mao', russian: 'Мао', japanese: '猫猫', past: true }, // то же написание — у текущего
    { id: 3, name: 'Fuyou', russian: 'Фуё', japanese: '芙蓉', past: true },
  ]);
  assert.deepEqual(matchText(m, '猫猫と芙蓉'), [{ id: 1, token: '猫猫' }, { id: 3, token: '芙蓉' }]);
});

test('Сверка Shikimori ↔ AniList: латиница, иероглифы целиком и по частям, неоднозначное — нет', () => {
  const shiki = [
    { id: 1, name: 'Maomao', japanese: '猫猫', synonyms: [] },
    { id: 2, name: 'Renshi', japanese: '壬氏', synonyms: [] }, // AniList: Jinshi — сойдётся по иероглифам
    { id: 3, name: 'Luohan Han', japanese: '漢 羅漢', synonyms: [] }, // AniList: Rakan / 羅漢 — по части имени
    { id: 4, name: 'Luomen Han', japanese: '漢 羅門', synonyms: [] }, // часть «漢» общая — по ней не сводим
    { id: 5, name: 'Landlord', japanese: '地主', synonyms: [] }, // в AniList нет
  ];
  const anilist = [
    { id: 10, full: 'Maomao', native: '猫猫', alternative: [], gender: 'Female' },
    { id: 11, full: 'Jinshi', native: '壬氏', alternative: ['Ka Zuigetsu'], gender: 'Male' },
    { id: 12, full: 'Rakan', native: '羅漢', alternative: [], gender: 'Male' },
    { id: 12, full: 'Rakan', native: '羅漢', alternative: [], gender: 'Male' }, // повтор из другого сезона
    { id: 13, full: 'Rakan Kan', native: '漢 羅門', alternative: [], gender: 'Male' },
  ];
  const m = matchAnilist(shiki, anilist);
  assert.equal(m.get(1)?.id, 10);
  assert.equal(m.get(2)?.id, 11);
  assert.equal(m.get(3)?.id, 12);
  assert.equal(m.get(4)?.id, 13);
  assert.equal(m.has(5), false);
});

test('Корейские имена: хангыль → катакана, долгие гласные, имена из меток говорящих', () => {
  // Данные «Во всеоружии: Сила артефактов» (Shikimori + AniList): японское имя — хангыль, ник — латиницей
  const cast = [
    { id: 1, name: 'Youngwoo Shin', russian: 'Ёну Син', japanese: '신 영우', synonyms: ['Grid'], altNames: ['신영우', 'Greed', 'Grid'] },
    { id: 2, name: 'Yura', russian: 'Юра', japanese: '유라', synonyms: ['Yura'], altNames: ['유라', 'Blood Witch'] },
    { id: 3, name: 'Irene Winston von Steim', russian: 'Ирэн', japanese: '아이린 윈스톤 폰 스테임', synonyms: [] },
    { id: 4, name: 'Vantner', russian: 'Вантнер', japanese: '반트너', synonyms: [] },
    { id: 5, name: 'Lord Ashur', russian: 'Лорд Ашур', japanese: 'アシュール伯爵', synonyms: [] },
    { id: 6, name: 'Seria', russian: 'Сэриа', japanese: 'セリア', synonyms: [] },
  ];
  assert.deepEqual(hangulToKatakana('지슈카'), ['ジシュカ', 'チシュカ']);
  assert.deepEqual(hangulToKatakana('유라'), ['ユラ']);
  const m = buildMatcher(cast);
  assert.deepEqual(matchText(m, 'ユラさん').map((x) => x.id), [2]);
  assert.deepEqual(matchText(m, 'アイリーン様').map((x) => x.id), [3]); // 아이린 → アイリン ↔ アイリーン
  assert.deepEqual(matchText(m, 'グリード'), []); // ника катаканой нет нигде

  const ev = (speakers, text) => ({ start: 0, end: 1, text, speakers, speech: true });
  const events = [ev(['グリード'], 'よし'), ev(['ベントナー'], 'ああ'), ev(['アシュルー'], 'ふん'),
    ev(['ブラディ'], 'アイリーン様'), ev(['商人'], 'グリードさん'), ev(['アナウンサー'], 'さて')];
  const learned = learnSpeakerNames(events, cast);
  const lm = buildMatcher(learned);
  assert.deepEqual(matchText(lm, 'グリードさん！').map((x) => x.id), [1]);
  assert.deepEqual(matchText(lm, 'ベントナー').map((x) => x.id), [4]);
  assert.deepEqual(matchText(lm, 'アシュルー伯爵').map((x) => x.id), [5]); // не Сэриа: гласные не те
  assert.deepEqual(matchText(lm, 'ブラディ'), []); // «Blood Witch» — не повод
  assert.deepEqual(matchText(lm, 'アナウンサー'), []);
  assert.equal(cast[0].altNames.length, 3); // исходный список не тронут
  const { mentions, speakers } = findMentions(events, lm);
  assert.deepEqual(speakers.map((s) => s.id), [1, 4, 5]);
  assert.deepEqual(mentions.map((x) => x.id), [3, 1]);
});

test('поиск по названию: «Русское / Romaji» ищем по частям, точное совпадение важнее первого', () => {
  assert.deepEqual(titleVariants('Голубая шкатулка 2 / Ao no Hako 2'), ['Голубая шкатулка 2', 'Ao no Hako 2']);
  assert.deepEqual(titleVariants('Fate/Zero'), ['Fate/Zero']); // без пробелов — часть названия
  assert.deepEqual(titleVariants('  Монолог   фармацевта 3 '), ['Монолог фармацевта 3']);
  assert.deepEqual(titleVariants('x'), []);

  // Как отвечает Shikimori: на всю строку — другое аниме первым, на русскую часть — точное
  const maou = { malId: '48418', russian: 'Непризнанный школой владыка демонов! … 2. Часть 2', name: 'Maou Gakuin no Futekigousha II Part 2' };
  const aoNoHako = { malId: '61323', russian: 'Голубая шкатулка 2', name: 'Ao no Hako Season 2' };
  assert.deepEqual(pickSearchHit([maou, aoNoHako], 'Голубая шкатулка 2 / Ao no Hako 2'), { hit: maou, exact: false });
  assert.deepEqual(pickSearchHit([aoNoHako], 'Голубая шкатулка 2'), { hit: aoNoHako, exact: true });
  // Русское название на сайте другое — точное совпадение по ромадзи
  const kanojo = { malId: '64131', russian: 'Её друг', name: 'Kanojo no Tomodachi' };
  assert.equal(pickSearchHit([kanojo], 'Подруга моей девушки').exact, false);
  assert.equal(pickSearchHit([kanojo], 'Kanojo no Tomodachi').exact, true);
  assert.equal(pickSearchHit([], 'что-то').hit, null);
});

test('Однознаковые имена — только отдельным словом; прозвища латиницей ищутся катаканой', () => {
  // «Необъятный океан», 3 серия: «時田 寿 行くぞ！», «トッキーとブッキーは？», метка «（寿）»
  const cast = [
    { id: 1, name: 'Ryuujirou Kotobuki', russian: 'Рюдзиро Котобуки', japanese: '寿 竜次郎', synonyms: ['Bukki'], altNames: ['寿竜次郎', 'Bukki'] },
    { id: 2, name: 'Shinji Tokita', russian: 'Синдзи Токита', japanese: '時田 信治', synonyms: ['Tokki'] },
    { id: 3, name: 'Azuma', russian: 'Адзума', japanese: '東', synonyms: ['Azuma'] },
    { id: 4, name: 'Aina Yoshiwara', russian: 'Айна Ёсивара', japanese: '吉原 愛菜', synonyms: ['Cakey'] },
  ];
  const m = buildMatcher(cast);
  const ids = (s) => matchText(m, s).map((x) => x.id).sort();
  assert.deepEqual(ids('時田 寿 行くぞ！'), [1, 2]);
  assert.deepEqual(ids('寿先輩 頑張って'), [1]);
  assert.deepEqual(ids('ほれ 東'), [3]);
  assert.deepEqual(ids('寿司を食べよう'), []); // внутри слова
  assert.deepEqual(ids('長寿の秘訣'), []);
  assert.deepEqual(ids('東に向かう'), []); // дальше хирагана — это не обращение
  assert.deepEqual(ids('東京'), []);
  assert.deepEqual(ids('トッキーとブッキーは？'), [1, 2]);
  assert.deepEqual(ids('ブッキング'), []);
  const { speakers } = findMentions([{ start: 0, end: 1, text: 'うむ', speakers: ['寿'], speech: true }], m);
  assert.deepEqual(speakers.map((s) => s.id), [1]);
  assert.equal(romajiToKatakana('Bukki'), 'ブッキ');
  assert.equal(romajiToKatakana('Ryuujirou'), 'リュージロー');
  assert.equal(romajiToKatakana('Cakey'), null); // не романдзи
  assert.equal(romajiToKatakana('Greed'), null);
});

test('«Давно не было»: последний раз, весь сезон, окно, пропуски и число серий', () => {
  const seen = new Map([[1, [10, 11, 12]], [2, [10]], [3, [10, 11]], [4, [10]], [5, [10]], [6, [10]], [7, [10]]]);
  const notes = recencyNotes(seen, 8, [10, 11, 12, 13, 14], new Set([14]));
  assert.deepEqual(notes[10], { kind: 'recent', ep: 7 }); // был в прошлой серии
  assert.deepEqual(notes[11], { kind: 'last', ep: 3 }); // не было в 4–7
  assert.deepEqual(notes[12], { kind: 'last', ep: 1 });
  assert.deepEqual(notes[13], { kind: 'new' }); // весь сезон проверен, нигде не было
  assert.deepEqual(notes[14], { kind: 'season' }); // был в прошлом сезоне
  // Не было две серии подряд — при «давно» = 3 ещё недавно, при 2 — уже давно
  assert.deepEqual(recencyNotes(seen, 6, [11])[11], { kind: 'recent', ep: 3 });
  assert.deepEqual(recencyNotes(seen, 6, [11], new Set(), 2)[11], { kind: 'last', ep: 3 });
  assert.deepEqual(recencyNotes(seen, 7, [11])[11], { kind: 'last', ep: 3 });
  assert.deepEqual(recencyNotes(seen, 8, [11], new Set(), 5)[11], { kind: 'recent', ep: 3 });
  assert.deepEqual(recencyNotes(seen, 8, [10], new Set(), 1)[10], { kind: 'recent', ep: 7 });
  // Проверены не все серии (окно или нет субтитров): за пропуск не заглядываем
  const gap = new Map([[1, [11]], [3, [10]], [4, [10]], [5, [10]], [6, [10]]]);
  assert.deepEqual(recencyNotes(gap, 7, [11, 12])[11], { kind: 'none', n: 4 });
  assert.deepEqual(recencyNotes(gap, 7, [12])[12], { kind: 'none', n: 4 });
  assert.deepEqual(recencyNotes(gap, 7, [12], new Set(), 5), {}); // 4 серии из 5 нужных — судить нельзя
  assert.deepEqual(recencyNotes(new Map([[5, [10]], [6, [10]]]), 7, [11]), {}); // две серии — мало
  assert.deepEqual(recencyNotes(new Map(), 1, [10]), {}); // первая серия
  assert.deepEqual(recencyNotes(new Map([[1, [10]]]), 2, [11]), { 11: { kind: 'new' } });

  assert.equal(recencyText({ kind: 'last', ep: 3 }), 'впервые с 3 серии');
  assert.equal(recencyText({ kind: 'none', n: 4 }), 'впервые за 4 серии');
  assert.equal(recencyText({ kind: 'none', n: 12 }), 'впервые за 12 серий');
  assert.equal(recencyText({ kind: 'none', n: 21 }), 'впервые за 21 серию');
  assert.equal(recencyText({ kind: 'season' }), 'впервые в этом сезоне');
  assert.equal(recencyText({ kind: 'new' }), 'новый персонаж');
  assert.equal(recencyText({ kind: 'recent', ep: 7 }), '');
  assert.equal(recencyText(null), '');

  assert.equal(forgetGap(5), 5);
  assert.equal(forgetGap('7'), 7);
  assert.equal(forgetGap(0), 3);
  assert.equal(forgetGap('abc'), 3);
  assert.equal(forgetGap(99), 30);
  assert.equal(forgetGap(2.4), 2);
});

test('«Сообщить о ложном баннере»: реплика по времени и готовая форма issue', () => {
  const { events } = parseSubtitle(CC_SRT, 'x.ja[cc].srt');
  assert.equal(lineAt(events, 170), '猫猫に聞いてみよう 壬氏様');
  assert.equal(lineAt(events, 161.7), '（壬氏）そうだ'); // round2 от 161.703 — та же реплика, с меткой говорящего
  assert.equal(lineAt(events, 500), '');
  assert.equal(fmtClock(75), '1:15');
  assert.equal(fmtClock(3725.9), '1:02:05');

  const base = {
    anime: { title: 'Монолог фармацевта', malId: 54492, episode: 20 },
    character: { id: 156096, ru: 'Жэньши', jp: '壬氏' },
    kind: 'mention', token: '壬氏', t: 170, offset: 85.5, line: '猫猫に聞いてみよう 壬氏様',
    subtitle: { name: 'Kusuriya 20.srt', custom: false }, site: 'yummyani', player: 'kodik.info', version: '0.3.7',
  };
  const url = new URL(falseBannerIssue(base));
  assert.equal(`${url.origin}${url.pathname}`, ISSUES_URL);
  const title = url.searchParams.get('title');
  const body = url.searchParams.get('body');
  assert.equal(title, 'Ложный баннер: Жэньши — «壬氏» (Монолог фармацевта, 20 серия)');
  assert.match(body, /\*\*Аниме:\*\* Монолог фармацевта — 20 серия \(MAL 54492\)/);
  assert.match(body, /shikimori\.io\/characters\/156096/);
  assert.match(body, /\*\*Реплика:\*\* 猫猫に聞いてみよう 壬氏様/);
  assert.match(body, /\*\*Время:\*\* 4:15 в видео \(в субтитрах 2:50, задержка \+85\.5 с\)/);
  assert.match(body, /Jimaku — Kusuriya 20\.srt/);
  assert.match(body, /yummyani · kodik\.info/);
  assert.match(body, /0\.3\.7/);

  const sp = new URL(falseBannerIssue({ ...base, kind: 'speaker', token: '', line: '', offset: -2, subtitle: { name: 'my.ass', custom: true } }));
  assert.match(sp.searchParams.get('title'), /метка говорящего/);
  assert.doesNotMatch(sp.searchParams.get('body'), /Реплика/);
  assert.match(sp.searchParams.get('body'), /задержка −2\.0 с/);
  assert.match(sp.searchParams.get('body'), /свой файл — my\.ass/);
});

test('Rutube: аниме, сезон, серия и озвучка из названия ролика', () => {
  const p = (title, category = 'Аниме', channel = '') => parseVideoTitle({ title, category, channel, tags: [] });
  // Сезон перед серией не путается с номером серии: «сезон 1 серия 72», «1 серия 3 сезона»
  assert.deepEqual(p('Блич - сезон 1 серия 72 / Bleach', 'Аниме', 'Анимешечка'),
    { anime: true, episode: 72, season: 1, year: null, titles: ['Блич', 'Bleach'], dub: 'Анимешечка' });
  assert.deepEqual(p('Наруто - 1 сезон 4 серия / Naruto').titles, ['Наруто', 'Naruto']);
  assert.equal(p('Наруто - 1 сезон 4 серия / Naruto').episode, 4);
  const sl = p('Поднятие уровня в одиночку - 1 серия 3 сезона');
  assert.equal(sl.episode, 1);
  assert.deepEqual(sl.titles, ['Поднятие уровня в одиночку 3']);
  // Название серии в «ёлочках», год в скобках, цифра внутри названия
  const h = p('Поднятие уровня в одиночку 1 серия «Я привыкну к этому» (аниме-сериал, 2024)');
  assert.deepEqual([h.titles, h.episode, h.year], [['Поднятие уровня в одиночку'], 1, 2024]);
  assert.deepEqual(p('Поднятие уровня в одиночку 2: Восстаньте из тени 1 серия (аниме-сериал, 2025)').titles, ['Поднятие уровня в одиночку 2: Восстаньте из тени']);
  // Студия озвучки в квадратных скобках важнее канала, пометки качества — не студия; сезон дописываем к названию
  const jjk = p('[4K] Магическая битва 3 СЕЗОН (Смертельная миграция) - 12 серия ФИНАЛ [OnWave]', 'Аниме', 'OnWave | Озвучка и дубляж');
  assert.deepEqual([jjk.titles, jjk.season, jjk.episode, jjk.dub], [['Магическая битва 3'], 3, 12, 'OnWave']);
  assert.deepEqual(p('Магическая битва 2 сезон  - 1 Серия  [OnWave]').titles, ['Магическая битва 2']);
  // Сезон уже в названии — не дописываем: «Фрирен 2», «2nd Season», «Overlord II»
  assert.deepEqual(p('Провожающая в последний путь Фрирен 2 - серия 10 / Sousou no Frieren 2nd Season').titles,
    ['Провожающая в последний путь Фрирен 2', 'Sousou no Frieren 2nd Season']);
  assert.deepEqual(p('Фрирен 2 сезон 9 серия | Sousou no Frieren 2nd Season').titles, ['Фрирен 2', 'Sousou no Frieren 2nd Season']);
  assert.deepEqual(p('Повелитель 2 сезон 3 серия / Overlord II').titles, ['Повелитель 2', 'Overlord II']);
  assert.deepEqual([p('Атака титанов S03E05').season, p('Атака титанов S03E05').episode], [3, 5]);
  assert.deepEqual(p('Серия 5. Тетрадь смерти').titles, ['Тетрадь смерти']);
  // Не в категории «Аниме», но слово «аниме» в названии — подходит
  assert.equal(p('Монолог фармацевта 2 сезон 11 серия аниме', 'Разное').anime, true);
  // Не серия аниме: обзор, реакция, анонс со сборником серий, озвучка глав манги, сериал не из аниме
  assert.equal(p('Монолог Фармацевта 1 серия 1 сезон | Реакция | Iromaic').anime, false);
  assert.equal(p('Обзор сериала "Монолог фармацевта" 1 сезон 1 серия', 'Сериалы').anime, false);
  assert.equal(p('Монолог фармацевта 3 сезон 1-4 серия [Анонс] [Дата выхода]').anime, false);
  assert.equal(p('Монолог Фармацевта (озвучка 1-11 глав)').anime, false);
  assert.equal(p('Сериал Тайны острова Мако 1 серия', 'Сериалы').anime, false);
  assert.equal(p('').anime, false);
  // Тег «anime» у ролика — тоже признак
  assert.equal(parseVideoTitle({ title: 'Хоримия 3 серия', category: 'Разное', tags: ['anime'] }).anime, true);
});

test('поиск по названию ролика: год и сериал важнее первого результата', () => {
  const movie = { malId: '59841', russian: 'Поднятие уровня в одиночку: Повторное пробуждение', kind: 'movie', airedOn: { year: 2024 } };
  const s2 = { malId: '58567', russian: 'Поднятие уровня в одиночку 2: Восстаньте из тени', kind: 'tv', airedOn: { year: 2025 } };
  const s1 = { malId: '52299', russian: 'Поднятие уровня в одиночку', kind: 'tv', airedOn: { year: 2024 } };
  // Без подсказок — как раньше: первый
  assert.equal(pickSearchHit([movie, s2, s1], 'Поднятие уровня в одиночку 3').hit, movie);
  // Ищем серию — фильм в последнюю очередь; год из названия ролика выбирает сезон
  assert.equal(pickSearchHit([movie, s2, s1], 'Поднятие уровня в одиночку 3', { series: true }).hit, s2);
  assert.equal(pickSearchHit([movie, s2, s1], 'Поднятие уровня в одиночку 3', { series: true, year: 2024 }).hit, s1);
  // Точное совпадение важнее всего
  assert.deepEqual(pickSearchHit([s2, s1], 'Поднятие уровня в одиночку', { year: 2025, series: true }), { hit: s1, exact: true });
  // Одни фильмы — берём первый, а не ничего
  assert.equal(pickSearchHit([movie], 'что-то', { series: true }).hit, movie);
});
