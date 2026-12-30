// 글을 미리 읽어서 요점과 본문 앞부분을 저장해 둔다. AI는 쓰지 않고, 글에 있는 문장을 그대로 골라낸다.
import fs from 'node:fs';
import dns from 'node:dns/promises';
import net from 'node:net';

// ===== 설정 =====
const KEEP_DAYS = 7;         // 읽어 둔 글을 보관하는 날 수
const PREVIEW = 1100;        // 창에 보여 줄 본문 길이 (나머지는 원문에서)
const TRANSLATE_DAY = 4500;  // 하루에 번역하는 글자 수 (MyMemory 무료 한도 5,000자)
const TRANSLATE_MAIL = 45000;   // 이메일 주소를 알려 줄 때 하루에 번역하는 글자 수 (무료 한도 50,000자)
const TITLE_ROOM = 3000;     // 그 가운데 제목 몫. 본문은 이만큼을 남겨 두고 쓴다

const AGENT = 'IssueBoard';
const UA = AGENT + '/1.0 (personal feed reader)';

// ===== 안전하게 가져오기 =====
// 글 주소가 이 PC나 집 안 네트워크를 가리키면 열지 않는다
const PRIVATE = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) PRIVATE.addSubnet(a, n, 'ipv4');
async function assertPublic(u) {
  if (!/^https?:$/.test(u.protocol) || (u.port && !['80', '443'].includes(u.port))) throw new Error('열 수 없는 주소');
  for (const { address, family } of await dns.lookup(u.hostname.replace(/^\[|\]$/g, ''), { all: true }))
    if (family === 4 ? PRIVATE.check(address, 'ipv4') : !/^[23]/.test(address)) throw new Error('열 수 없는 주소');
}
async function fetchBytes(url, { robots = true, limit = 4e6, accept = null, part = false } = {}) {
  let u = new URL(url);
  for (let hop = 0; hop < 6; hop++) {
    await assertPublic(u);
    if (robots && !(await allowed(u)).ok) throw new Error('사이트가 자동 읽기를 막음');
    const r = await fetch(u, { redirect: 'manual', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { u = new URL(r.headers.get('location'), u); continue; }
    if (!r.ok) throw new Error('응답 ' + r.status);
    const type = r.headers.get('content-type') ?? '';
    if (accept && !accept.test(type)) throw new Error('글이 아닌 파일');
    const parts = []; let size = 0;
    for await (const c of r.body) { parts.push(c); if ((size += c.length) > limit) { if (!part) throw new Error('파일이 너무 큼'); break; } }
    return { buf: Buffer.concat(parts), type };
  }
  throw new Error('주소가 계속 바뀜');
}
async function fetchText(url, { robots = true, limit = 4e6 } = {}) {
  const { buf, type } = await fetchBytes(url, { robots, limit, part: true, accept: robots ? /html|text\/plain/i : null });
  const cs = type.match(/charset=["']?([\w-]+)/i)?.[1] ?? buf.subarray(0, 2000).toString('latin1').match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? 'utf-8';
  try { return new TextDecoder(cs).decode(buf); } catch { return buf.toString('utf8'); }
}

// robots.txt 지키기: 막아 둔 글은 읽지 않고, 참고용으로만 쓰라고 한 사이트는 글을 짧게만 보여 준다
const robotsCache = new Map();
export async function allowed(u) {
  const hit = robotsCache.get(u.origin);
  let rules = hit && Date.now() - hit.at < 24 * 3600e3 ? hit.rules : null;
  if (!rules) {
    rules = { list: [], brief: false };
    const txt = await fetchText(u.origin + '/robots.txt', { robots: false, limit: 5e5 }).catch(e => /응답 4/.test(e.message) ? '' : Promise.reject(e));
    let agents = [], inRules = false;
    for (const line of /^\s*</.test(txt) ? [] : txt.split(/\r?\n/)) {
      const m = line.replace(/#.*/, '').match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/);
      if (!m) continue;
      const k = m[1].toLowerCase();
      if (k === 'user-agent') { if (inRules) { agents = []; inRules = false; } agents.push(m[2].toLowerCase()); continue; }
      inRules = true;
      if (!agents.includes('*') && !agents.includes(AGENT.toLowerCase())) continue;
      if ((k === 'allow' || k === 'disallow') && m[2]) rules.list.push({ ok: k === 'allow', len: m[2].length, re: new RegExp('^' + m[2].replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\$(?!$)/g, '\\$')) });
      if (k === 'content-signal' && /ai-input\s*=\s*no|use\s*=\s*(reference|immediate)/i.test(m[2])) rules.brief = true;
    }
    robotsCache.set(u.origin, { at: Date.now(), rules });
  }
  const p = u.pathname + u.search;
  const best = rules.list.filter(r => r.re.test(p)).sort((a, b) => b.len - a.len || b.ok - a.ok)[0];
  return { ok: best?.ok ?? true, brief: rules.brief };
}

// ===== 본문 뽑기 =====
const BODY = {
  yna: /<(article|div)[^>]*class="[^"]*story-news/, donga: /<(section|div)[^>]*class="[^"]*news_view/, hani: /<(div)[^>]*class="[^"]*article-text/,
  dc: /<(div)[^>]*class="[^"]*write_div/, theqoo: /<(div)[^>]*class="[^"]*xe_content/, dogdrip: /<(div)[^>]*class="[^"]*xe_content/,
  arca: /<(div)[^>]*class="[^"]*article-content/, ruliweb: /<(div)[^>]*class="[^"]*view_content/, rulinews: /<(div)[^>]*class="[^"]*(?:view_content|news_content)/,
  clien: /<(div)[^>]*class="content"/, inven: /<(div)[^>]*id="powerbbsContent/, ou: /<(div)[^>]*class="[^"]*viewContent/,
  gamemeca: /<(div)[^>]*class="article"/, dcai: /<(div)[^>]*class="[^"]*write_div/, svr: /<(div)[^>]*class="document_\d+[^"]*xe_content/,
  gametoc: /<(article|div)[^>]*id="article-view-content-div"/, khgames: /<(article|div)[^>]*id="article-view-content-div"/, gamevu: /<(article|div)[^>]*id="article-view-content-div"/, gameple: /<(article|div)[^>]*id="article-view-content-div"/,
};
const DEFAULT_BODY = /<(article|div|section)[^>]*(?:itemprop="articleBody"|id="articleBody")/i;
const WEB_BODY = [/<(div)[^>]*id="(?:realArtcContents|articleBody|article-view-content-div|newsContent|news_body_area|dic_area|articeBody|article_body)"/i, /<(div|section)[^>]*class="[^"]*(?:article[-_]?(?:body|content|txt|text|view)|news[-_]?(?:body|txt|text|cnt|content)|view[-_]?(?:con|text|txt)|story-news)/i, /<(article)\b/i];
function cut(html, re) {
  const m = re.exec(html); if (!m) return '';
  const tag = new RegExp(`<(/?)${m[1]}\\b`, 'gi'); tag.lastIndex = m.index;
  for (let depth = 0, t; (t = tag.exec(html));) { depth += t[1] ? -1 : 1; if (!depth) return html.slice(m.index, t.index); }
  return html.slice(m.index, m.index + 60000);
}
export function plain(html, text) {
  return html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|iframe|button|nav|form|figcaption|header|footer|aside|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(p|span|em)\b[^>]*class="[^"]*caption[^"]*"[^>]*>[\s\S]*?<\/\1>/gi, ' ')   // 사진 설명
    .replace(/<\/?(?:strong|b|em|i|u|span|a|code|mark|font)\b[^>]*>/gi, '').replace(/<(?:br|\/p|\/div|\/li|\/h\d|\/tr)\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, ' ').split('\n').map(text).filter(Boolean).join('\n');
}
const meta = (html, name) => html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*>`, 'i'))?.[0].match(/content=(["'])([\s\S]*?)\1/i)?.[2] ?? '';
export async function read(item, desc, text) {
  const html = await fetchText(item.url), { brief } = await allowed(new URL(item.url));
  let body = '', lead = false;
  if (item.source === 'chosun' || (item.source === 'web' && /(^|\.)chosun\.com$/.test(new URL(item.url).host))) {
    body = [...html.matchAll(/"_id":"\w+","content":("(?:[^"\\]|\\.)*")/g)].map(m => JSON.parse(m[1])).filter(t => !/custom-ad/.test(t)).map(t => plain(t, text)).join('\n');
  } else {
    body = plain(cut(html, BODY[item.source] ?? DEFAULT_BODY), text);
    if (body.length < 60 && item.source === 'hn') body = plain(cut(html, /<(article)\b/i) || cut(html, /<(main)\b/i), text) || (html.match(/<p\b[\s\S]*?<\/p>/gi) ?? []).map(x => plain(x, text)).join('\n');
  }
  // 검색어에 딸린 기사는 언론사가 제각각이라, 본문 자리를 차례로 찾아 보고 없으면 기사 소개 글을 쓴다
  if (item.source === 'web') {
    for (const re of WEB_BODY) { if (body.length >= 200) break; const t = plain(cut(html, re), text); if (t.length > body.length) body = t; }
    if (body.length < 120) { const t = text(meta(html, 'og:description')); if (t.length > 30) { body = t; lead = true; } }
  }
  body = body.replace(/\[원본 보기\]|기사를 읽어드립니다\.|^(?:광고|원문 보기)$/gm, '').replace(/https?:\/\/\S+/g, '').replace(/\n\s*\n+/g, '\n');
  if (body.length < 60 && desc?.length > body.length) body = desc;
  return { body: body.trim(), brief, image: text(meta(html, 'og:image')), time: Date.parse(meta(html, 'article:published_time')) || 0, lead };
}

// ===== 대표 사진 =====
// 언론사와 유튜브가 대표로 정한 사진만 쓴다. 너무 작거나 길쭉한 것, 로고와 기본 그림은 뺀다. 커뮤니티 그림은 아예 받지 않는다.
const NO_PICTURE = new Set(['svr', 'dcai', 'agihunt', 'geeknews', 'cliennews', 'hn', 'dc', 'theqoo', 'arca', 'ruliweb', 'clien', 'bobae', 'inven', 'ou', 'dogdrip', 'fmkorea', 'instiz', 'ppomppu']);
const PLACEHOLDER = /(?<![a-z])(default|logo|no_?ima?ge?|blank|favicon|sns_|share_)/i;
function measure(b) {
  if (b.length > 30 && b.readUInt32BE(0) === 0x89504e47) return { type: 'image/png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.length > 30 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const kind = b.toString('latin1', 12, 16), type = 'image/webp';
    if (kind === 'VP8X') return { type, w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    if (kind === 'VP8L') { const n = b.readUInt32LE(21); return { type, w: (n & 0x3fff) + 1, h: ((n >>> 14) & 0x3fff) + 1 }; }
    return { type, w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
  }
  if (b.length > 4 && b.readUInt16BE(0) === 0xffd8) for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { type: 'image/jpeg', w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
    i += m === 0xff ? 1 : (m >= 0xd0 && m <= 0xd8) || m === 1 ? 2 : 2 + b.readUInt16BE(i + 2);
  }
  return null;
}
async function picture(url) {
  if (!/^https?:\/\//.test(url) || PLACEHOLDER.test(url)) return null;
  const m = await fetchBytes(url, { limit: 2e5, part: true }).then(r => measure(r.buf)).catch(() => null);
  return m && m.w >= 600 && m.h >= 300 && m.w / m.h >= 1.1 && m.w / m.h <= 2.2 ? { url, w: m.w, h: m.h } : null;
}
const shots = new Map();
export async function pictureBytes(url) {
  if (!shots.has(url)) {
    const { buf } = await fetchBytes(url, { limit: 8e6 }), m = measure(buf);
    if (!m) throw new Error('그림이 아님');
    shots.set(url, { buf, type: m.type }); if (shots.size > 40) shots.delete(shots.keys().next().value);
  }
  return shots.get(url);
}

// ===== 유튜브 =====
// 설명 글은 대부분 광고와 링크라서 통째로 보여 주지 않고, 채널·날짜·한 줄 내용만 뽑는다
const KIND = { Music: '음악', Gaming: '게임', Entertainment: '예능', 'Film & Animation': '영화·애니메이션', 'News & Politics': '뉴스', Sports: '스포츠', 'People & Blogs': '일상', Comedy: '코미디', 'Howto & Style': '생활 정보', 'Science & Technology': '과학·기술', Education: '교육', 'Travel & Events': '여행', 'Autos & Vehicles': '자동차', 'Pets & Animals': '동물' };
const PROMO = /https?:|www\.|@|#|문의|구독|좋아요|알림|알람|광고|협찬|출처|BGM|생방송|방송 ?(영상|시간|국)|팬카페|인스타|틱톡|트위터|플레이리스트|저작권|copyright|subscribe|follow|provided to|released on|auto-generated|license|℗|©|멤버십|유료|감사합니다|환영합니다|오신 ?것|\d{1,2}:\d{2}|[─━═-]{3,}|^.{1,40}\s?[:：▶▷]\s?/i;
export async function readVideo(item) {
  const html = await fetchText('https://www.youtube.com/watch?v=' + new URL(item.url).pathname.slice(1));
  const get = key => { const m = html.match(new RegExp(`"${key}":("(?:[^"\\\\]|\\\\.)*")`)); return m ? JSON.parse(m[1]) : ''; };
  const channel = get('ownerChannelName').replace(/ - Topic$/, '');
  if (!channel) throw new Error('영상 정보를 찾지 못함');
  const lines = get('shortDescription').split('\n').map(x => x.trim()), sec = +get('lengthSeconds');
  const key = t => t.toLowerCase().replace(/[^0-9a-z가-힣]/g, ''), title = key(item.title);
  const line = lines.filter(x => !PROMO.test(x)).map(x => x.replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '').replace(/^[\s\-•*]+/, '').trim())
    .find(x => x.length >= 18 && /[가-힣]/.test(x) && /([다요죠까]|[!?…])[.!?"”’)]*$|\.$/.test(x) && !title.includes(key(x)) && !key(x).includes(title));
  const parts = lines.map(x => x.match(/^[([]?\d{1,2}:\d{2}(?::\d{2})?[)\]]?\s*[-–:]?\s*(.{2,30})$/)?.[1]).filter(x => x && !/인트로|아웃트로|오프닝|엔딩|intro|outro|다음 영상|마무리/i.test(x));
  const long = sec >= 3600 ? `${Math.floor(sec / 3600)}시간 ${Math.floor(sec % 3600 / 60)}분` : sec >= 60 ? `${Math.floor(sec / 60)}분${sec % 60 ? ` ${sec % 60}초` : ''}` : `${sec}초`;
  const kind = `${long}짜리 ${KIND[get('category')] ?? ''} 영상`.replace('  ', ' ');
  const gist = line ? (line.split(/(?<=[다요]\.)\s/)[0].length > 110 ? line.slice(0, 108) + '…' : line.split(/(?<=[다요]\.)\s/)[0]) : parts.length >= 3 ? `${kind} (${parts.slice(0, 3).join(', ')})` : kind;
  return { points: [], paras: [], note: '', channel, time: Date.parse(get('publishDate')) || 0, gist, image: await picture(text1(meta(html, 'og:image'))) };
}
const text1 = s => s.replace(/&amp;/g, '&');

// ===== 요점 고르기 =====
const JUNK = /무단\s*전재|재배포|저작권|ⓒ|©|기자\s*=?\s*$|[\w.]+@[\w.]+|^\s*▲|사진\s*[=제]|자료\s*사진|연합뉴스\s*제공|송고$|구독|좋아요|이미지 확대|^출처|^\[?기사 본문|기사와 (직접적인 )?관련|제보는|카카오톡|인용 보도|프로그램명|동영상으로 확인|문의\s*:/;
const JOSA = /(에서는|으로는|에게서|이라고|라고|이라는|라는|에서|에게|으로|까지|부터|보다|처럼|이나|은|는|이|가|을|를|의|에|와|과|도|로|만)$/;
const stem = t => t.toLowerCase().split(/[^0-9a-z가-힣]+/).map(w => w.length >= 3 ? w.replace(JOSA, '') : w).filter(w => w.length >= 2);
export function digest(title, body) {
  const lines = body.split('\n').map(x => x.replace(/^\([^)]{1,20}=[^)]*\)\s*(?:[가-힣]{2,4}\s*기자\s*=\s*)?/, '').trim()).filter(x => x && !JUNK.test(x.length < 160 ? x : ''));
  const isSentence = x => /[.!?…"”’'다요음함임됨]$/.test(x) && x.length > 24;
  // 기사 맨 앞에 짧은 부제목이 이어지면 기자가 뽑은 요점이므로 그대로 쓴다
  const subs = []; for (const x of lines) { if (x.length >= 8 && x.length <= 48 && !/[.다요]$/.test(x)) subs.push(x); else break; }
  const text = lines.slice(subs.length);
  const paras = (text.length ? text : lines).filter(x => x.length > 1);
  if (subs.length >= 2 && subs.length <= 5 && paras.join('').length > 200) return { points: subs, paras };
  const sents = paras.flatMap(p => p.split(/(?<=[다요음함임됨]\.["”’']?)\s+|(?<=[a-z\d)]{2}[.!?]["”]?)\s+(?=[A-Z"“])/)).map(x => x.trim()).filter(x => isSentence(x) && x.length < 260 && !JUNK.test(x));
  if (sents.length < 4) return { points: [], paras };
  const freq = new Map(); for (const x of sents) for (const w of new Set(stem(x))) freq.set(w, (freq.get(w) ?? 0) + 1);
  const key = new Set(stem(title)), scored = sents.slice(0, 40).map((x, i) => {
    const w = [...new Set(stem(x))];
    const centre = w.reduce((a, k) => a + (freq.get(k) > 1 ? Math.log(freq.get(k)) : 0), 0) / Math.sqrt(w.length + 4);
    return { x, i, w, s: centre + w.filter(k => key.has(k)).length * 0.5 + (i === 0 ? 1.6 : i < 3 ? 0.5 : 0) + (/\d/.test(x) ? 0.3 : 0) - (/^(그|이|또|하지만|그러나|한편|그는|그녀)\s/.test(x) ? 0.7 : 0) - (x.length > 150 ? 0.6 : 0) };
  }).sort((a, b) => b.s - a.s);
  const out = [];
  for (const c of scored) { if (out.length === 3) break; if (!out.some(o => c.w.filter(k => o.w.includes(k)).length > Math.min(c.w.length, o.w.length) * 0.5)) out.push(c); }
  return { points: out.sort((a, b) => a.i - b.i).map(c => c.x), paras };
}

// ===== 번역 (MyMemory 무료 번역. 공개된 글의 제목과 요점만 보낸다) =====
// mail()이 이메일 주소를 주면 함께 보내서 하루 한도를 늘린다
export function translator(file, mail) {
  let box = { day: '', used: 0, title: 0, t: {} }, fails = 0, quiet = 0; try { box = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  // 옮긴 문장은 PC와 GitHub 서버가 나눠 쓰고, 하루에 쓴 양은 한도가 따로라서 나누지 않는다
  return Object.assign(translate, { had: en => box.t[en.slice(0, 450)], all: () => box.t, merge: t => { box.t = { ...t, ...box.t }; } });
  async function translate(en, part = 'title') {
    en = en.slice(0, 450);
    if (box.t[en]) return box.t[en];
    if (Date.now() < quiet) return '';   // 두 번 이어서 답이 없으면 10분 동안 묻지 않는다
    const day = new Date().toDateString(); if (box.day !== day) { box.day = day; box.used = box.title = 0; }
    const who = mail(), most = who ? TRANSLATE_MAIL : TRANSLATE_DAY, spare = part === 'title' ? 0 : Math.max(0, TITLE_ROOM - (box.title ?? 0));
    if (box.used + en.length + spare > most) return '';
    box.used += en.length; if (part === 'title') box.title = (box.title ?? 0) + en.length;
    try {
      const j = await (await fetch('https://api.mymemory.translated.net/get?langpair=en|ko&q=' + encodeURIComponent(en) + (who && '&de=' + encodeURIComponent(who)), { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(12000) })).json();
      const ko = j.responseData?.translatedText ?? ''; fails = 0;
      if (j.quotaFinished || +j.responseStatus !== 200) { box.used = most; return ''; }
      if (!/[가-힣]/.test(ko)) return '';
      box.t[en] = ko; box.t = Object.fromEntries(Object.entries(box.t).slice(-20000));   // 한 번 옮긴 글은 오래 보관해서 다시 묻지 않는다
      fs.writeFileSync(file, JSON.stringify(box));
      return ko;
    } catch { if (++fails > 1) { fails = 0; quiet = Date.now() + 6e5; } return ''; }
  }
}

// ===== 읽어서 저장하기 =====
export function library(file, text, translate) {
  let saved = {}; try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const running = new Map(); let dirty = false;
  const has = url => saved[url] && Date.now() - saved[url].at < KEEP_DAYS * 864e5 && !(saved[url].later && new Date(saved[url].at).toDateString() !== new Date().toDateString());   // 번역하지 못한 글은 다음 날 다시 해 본다
  async function make(item, desc) {
    if (item.source === 'youtube') return readVideo(item).catch(() => ({ points: [], paras: [], note: '영상 정보를 가져오지 못했어요.', retry: true }));
    if (item.source === 'fmkorea') return { points: [], paras: [], note: '에펨코리아는 글을 다른 곳에서 읽는 것을 막아 두었어요. 제목을 누르면 원문이 열려요.' };
    let body = '', brief = false, failed = '', image = '', time = 0, lead = false;
    if (item.source === 'geeknews') {   // 긱뉴스는 RSS에 한국어 요점이 들어 있다
      const points = (desc ?? '').split('\n').map(x => x.trim()).filter(x => x.length > 10);
      if (points.length > 1 && !/[임음함됨다.]$/.test(points.at(-1))) points.pop();   // 잘린 마지막 줄은 뺀다
      return { points, paras: [], note: '' };
    }
    if (item.source === 'agihunt') {   // X 글은 읽을 수 없어서, AGI Hunt가 영어로 적어 준 요약을 옮긴다
      const ko = [], en = (desc ?? '').split(/(?<=[a-z\d)"”%][.!?]["”]?)\s+(?=[A-Z"“$\d])/).filter(Boolean);
      // 하루 번역 한도를 여러 글이 나눠 쓰게, 앞에서부터 260자 안팎만 옮긴다
      let n = 0, done = en.length > 0;
      for (const x of en) { if (n && n + x.length > 260) break; n += x.length; const t = await translate(x, 'body'); if (!t) { done = false; break; } ko.push(t); }
      return { points: [], paras: done ? ko : en, note: done ? 'X에서 퍼진 소식의 요약을 자동 번역했어요. 어색할 수 있어요. 제목을 누르면 X 원문이 열려요.' : 'X에서 퍼진 소식의 요약이에요. 제목을 누르면 X 원문이 열려요.', later: !done, ...(!done && { en: true }) };
    }
    try { ({ body, brief, image, time, lead } = await read(item, desc, text)); } catch (e) { failed = e.message; body = desc ?? ''; }
    // 여러 기사가 똑같이 쓰는 그림은 대표 사진이 아니라 기본 그림이므로 뺀다
    const shot = NO_PICTURE.has(item.source) || Object.entries(saved).some(([u, v]) => u !== item.url && v.s.image?.url === image) ? null : await picture(image);
    const extra = { time, ...(shot && { image: shot }) };
    if (body.length < 10) return { ...extra, points: [], paras: [], note: failed ? `이 글은 여기서 읽을 수 없어요. (${failed}) 제목을 누르면 원문이 열려요.` : '그림이나 영상이 대부분인 글이에요. 제목을 누르면 원문이 열려요.', retry: !!failed };
    let { points, paras } = digest(item.title, body);
    const limit = brief ? 400 : PREVIEW, show = []; let n = 0, more = false;
    for (const p of paras) { if (n >= limit) { more = true; break; } const c = p.length > limit - n + 120 ? p.slice(0, limit - n) + '…' : p; show.push(c); n += c.length; }
    let note = more ? '글 앞부분이에요. 제목을 누르면 원문에서 이어 볼 수 있어요.' : lead ? '기사에 딸린 짧은 소개 글이에요. 제목을 누르면 원문에서 읽을 수 있어요.' : '';
    if (item.source === 'hn') {
      const pick = (points.length ? points : show).slice(0, 2), ko = [];   // 번역 한도를 아끼려고 핵심 두 문장만 옮긴다
      for (const x of pick) { const t = await translate(x, 'body'); if (!t) break; ko.push(t); }
      if (ko.length) return { points: ko, paras: [], note: '영어 글의 요점을 자동 번역했어요. 어색할 수 있어요.' };
      note = '';
    }
    if (!show.length) return { ...extra, points: [], paras: [], note: '그림이나 영상이 대부분인 글이에요. 제목을 누르면 원문이 열려요.' };
    if (n < 350) points = [];   // 짧은 글은 요점을 따로 뽑지 않고 그대로 보여 준다
    return { ...extra, points, paras: show, note, retry: !!failed, later: item.source === 'hn', ...(item.source === 'hn' && { en: true }) };
  }
  const load = (item, desc) => {
    if (has(item.url)) return Promise.resolve(saved[item.url].s);
    if (!running.has(item.url)) running.set(item.url, make(item, desc).then(({ retry, later, ...s }) => { if (!retry) { saved[item.url] = { at: Date.now(), s, later }; dirty = true; } else if (has(item.url)) return saved[item.url].s; return s; }).finally(() => running.delete(item.url)));
    return running.get(item.url);
  };
  // 중간에 꺼져도 읽어 둔 글이 남게, 읽는 동안에도 5초마다 저장한다
  let wrote = 0;
  const save = () => { if (!dirty) return; dirty = false; wrote = Date.now(); saved = Object.fromEntries(Object.entries(saved).filter(([u]) => has(u)).slice(-1500)); fs.writeFileSync(file, JSON.stringify(saved)); };
  // 사이트마다 1초 넘게 쉬면서 차례로 미리 읽는다
  async function prepare(list) {
    const hosts = Map.groupBy(list.filter(x => !has(x.item.url)), x => new URL(x.item.url).host);
    await Promise.all([...hosts.values()].map(async q => { for (const { item, desc } of q) { await load(item, desc).catch(() => {}); if (Date.now() - wrote > 5000) save(); await new Promise(r => setTimeout(r, item.source === 'gamemeca' ? 30000 : 1200)); } }));
    save();
  }
  const merge = more => { for (const [u, v] of Object.entries(more)) if (!saved[u] || (saved[u].later && !v.later)) { saved[u] = v; dirty = true; } save(); };
  return { load, prepare, merge, all: () => Object.fromEntries(Object.entries(saved).filter(([u]) => has(u))), peek: url => saved[url]?.s, texts: () => Object.values(saved).map(v => [...v.s.points, ...v.s.paras].join(' ')) };
}
