// ㅇㅇㅇ: 여러 사이트의 제목과 링크만 모아서 이 PC의 브라우저에 보여 준다.
// 이 서버는 이 PC(127.0.0.1)에서만 열린다. 휴대폰에서는 site.mjs가 잠가서 올린 사본을 본다.
// 휴대폰에서 업데이트를 누르면 GitHub 서버가 이 파일을 한 번 돌린다(update.yml, CLOUD). 그때는 화면을 열지 않고 글만 모아 올린다.
// GitHub 서버는 하루 네 번 새 글을 따로 모아 두기도 한다(gather.yml, GATHER). 화면은 바꾸지 않고, 업데이트를 누를 때 이어받는다.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { library, translator, plain, allowed, pictureBytes } from './summary.mjs';
import { rank, twins, words, SAME } from './rank.mjs';
import { CLOUD, GATHER, keepVersion, publish, pull, pushPool, ready } from './site.mjs';

// ===== 설정 =====
const PORT = 47613;
const KEEP_DAYS = 14;        // 받아 둔 글을 며칠 동안 목록과 검색에 남길지
const KEEP_ALL = 48;         // 최근 몇 시간의 글을 하나도 지우지 않고 남길지
const KEEP_MOST = 1500;      // 그보다 오래된 글은 종류마다 몇 개까지 남길지 (넘치면 커뮤니티는 댓글이 적은 글부터, 나머지는 적은 곳이 다룬 글부터 지운다)
const DEEP_HOUR = 12;        // 마지막으로 받은 지 이만큼 지났으면 게시판을 끝 쪽까지 읽는다. 그보다 짧으면 지난번에 받은 글이 나올 때까지만 읽는다
const LIST_MIN = 30;         // 언론사의 뉴스 목록을 읽은 지 몇 분이 지나면 다시 읽을지. RSS에 없는 기사를 여기서 채운다
const COOL_SEC = 10;         // 업데이트를 눌렀을 때 다시 받기까지 기다리는 초
const EXTRA_TOP = 6;         // 검색어와 유튜브를 몇 위까지 보여 줄지
const READ_AHEAD = 120;      // 순위가 높은 글 몇 개를 미리 읽어 둘지
const READ_EACH = 60;        // 종류마다 적어도 몇 개를 미리 읽어 둘지 (휴대폰에서는 미리 읽은 글만 본문이 보인다)
const REST_AFTER = 2;        // 몇 번 잇따라 실패하면 그 출처를 쉬게 할지
const REST_MIN = 15;         // 쉬는 출처를 몇 분마다 다시 확인할지
const OLD_HOUR = 12;         // 받지 못한 출처의 예전 글을 몇 시간까지 보여 줄지
const RETRY = [3, 10];       // 연결이 끊기거나 답이 없으면 몇 초 쉬었다가 다시 물을지 (두 번 더). 막았다는 답이면 다시 묻지 않는다
const LATE_SEC = 2;          // 답이 느린 출처(AGI Hunt)를 몇 초까지 기다릴지. 넘으면 나머지를 먼저 보여 주고 나중에 끼워 넣는다
const WAIT_SEC = 5;          // 나머지 출처도 모두 합쳐 몇 초까지만 기다릴지. 못 온 곳은 받아 둔 글을 먼저 보여 주고 나중에 끼워 넣는다
const CLOUD_WAIT_SEC = 13;   // GitHub 서버에서는 WAIT_SEC 대신 이만큼 기다린다. 미국에 있어서 7초 안에는 34곳 가운데 14곳, 15초 안에는 30곳이 온다
const CLOUD_LATE_SEC = 80;   // GitHub 서버에서 늦거나 다시 묻는 출처를 몇 초까지 기다릴지
const CLOUD_READ_SEC = 75;   // GitHub 서버에서 본문을 몇 초까지 미리 읽을지 (목록은 그 전에 휴대폰으로 먼저 보낸다)
const GATHER_SEC = 240;      // 뒤에서 모을 때 늦은 출처를 몇 초까지 기다릴지
const QUIT_MIN = 15;         // 화면을 닫고 몇 분 뒤에 스스로 꺼질지
const FIRST_ALL = 200, FIRST_EACH = 60, FIRST_READ = 30;   // 휴대폰에 먼저 보내는 작은 사본에 넣을 글: 랭킹 앞쪽, 종류마다 앞쪽, 본문까지 넣을 글
const POOL_HOUR = 30;        // 뒤에서 모아 둔 글이 이만큼 오래됐으면 정보 창에서 알린다
const UA = 'IssueBoard/1.0 (personal feed reader)';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const CACHE = path.join(DIR, 'data.json');

// ===== 글자 다루기 =====
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', middot: '·', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—' };
const decode = s => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, c) => {
  if (c[0] !== '#') return NAMED[c.toLowerCase()] ?? all;
  const n = /^#x/i.test(c) ? parseInt(c.slice(2), 16) : +c.slice(1);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
});
const text = s => decode(decode(String(s ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, ' '))).replace(/\s+/g, ' ').trim();
const num = s => +String(s ?? '').replace(/[^\d]/g, '') || 0;
const pick = (s, re) => s.match(re)?.[1] ?? '';
const rest = ms => new Promise(r => setTimeout(r, ms));
// 같은 기사인데 받는 곳마다 다르게 붙는 꼬리표를 떼어 주소를 하나로 맞춘다
const tidy = u => u.replace(/([?&])(?:utm_\w+|plink|cooper)=[^&#]*/g, '$1').replace(/&{2,}/g, '&').replace('?&', '?').replace(/[?&]+$/, '').replace(/(khan\.co\.kr\/article\/\d+)\/$/, '$1');

const OPEN_API = 'https://hacker-news.firebaseio.com/';   // 해커뉴스가 프로그램용으로 공개한 공식 API
const REFUSED = /^응답 4|막음|열 수 없는 주소/;
async function get(url, wait = 20) {
  for (let n = 0; ; n++) {
    try { return await getOnce(url, wait); }
    catch (e) {
      if (REFUSED.test(e.message)) throw e;
      if (n === RETRY.length) throw new Error(e.name === 'TimeoutError' ? '답이 너무 늦음' : /^응답/.test(e.message) ? e.message : '연결되지 않음');
      await new Promise(r => setTimeout(r, RETRY[n] * 1e3));
    }
  }
}
async function getOnce(url, wait) {
  if (!url.startsWith(OPEN_API) && !(await allowed(new URL(url))).ok) throw new Error('사이트가 자동 읽기를 막음');   // 규칙이 바뀌면 바로 멈춘다
  const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(wait * 1000) });
  if (!r.ok) throw new Error('응답 ' + r.status);
  return new TextDecoder(/charset=euc-kr/i.test(r.headers.get('content-type') ?? '') ? 'euc-kr' : 'utf-8').decode(await r.arrayBuffer());
}

// ===== 읽는 방법 =====
const rss = url => async () => {
  const xml = await get(url);
  return (xml.match(/<item[\s>][\s\S]*?<\/item>/g) ?? []).map(x => ({
    title: text(pick(x, /<title>([\s\S]*?)<\/title>/)),
    url: tidy(text(pick(x, /<link>([\s\S]*?)<\/link>/))),
    time: Date.parse(text(pick(x, /<(?:pubDate|dc:date)>([\s\S]*?)<\/(?:pubDate|dc:date)>/))) || 0,
    desc: plain(decode(pick(x, /<content:encoded>([\s\S]*?)<\/content:encoded>/) || pick(x, /<description>([\s\S]*?)<\/description>/)).replace(/<!\[CDATA\[|\]\]>/g, ''), text),
  }));
};
// 언론사가 검색엔진에 보여 주려고 공개한 뉴스 목록(robots.txt에 적어 둔 주소)을 읽는다. 제목과 시각이 하루에서 사흘치까지 들어 있다.
// RSS는 최근 2~9시간치뿐이고 그 안에서도 빠지는 기사가 있어서(조선일보는 절반, SBS는 거의 다) 나머지를 여기서 채운다. 사진 한 장, 인사, 부고 같은 알림은 뺀다.
const NOTICE = /^\s*[[<(〈【]\s*(사진|포토|화보|그래픽|표|인사|부고|부음|동정|게시판|알림|공고|오늘의 운세)/;
async function listed(urls) {
  const out = []; let failed = '';
  for (const u of urls) {
    await rest(1200);   // 같은 사이트에는 1초 넘게 쉬면서 묻는다
    try { for (const [x] of (await get(u)).matchAll(/<url>[\s\S]*?<\/url>/g)) out.push({ title: text(pick(x, /<news:title>([\s\S]*?)<\/news:title>/)), url: tidy(text(pick(x, /<loc>([\s\S]*?)<\/loc>/))), time: Date.parse(text(pick(x, /<news:publication_date>([\s\S]*?)<\/news:publication_date>/))) || 0 }); }
    catch (e) { failed = e.message; console.error(u, failed); }   // 하나가 안 열려도 나머지는 받는다
  }
  return { list: out.filter(x => !NOTICE.test(x.title)), failed };
}
// 목록을 읽은 지(since) 30분이 넘었으면 다시 읽는다. 바로 이어서 눌렀을 때는 RSS만 받고, 빠진 기사는 다음에 채운다. 시각이 없는 기사(한겨레)가 있으면 목록에서 시각을 찾는다
const hole = (items, since) => Date.now() - since > LIST_MIN * 6e4 || items.some(x => !x.time);
// 게시판마다 다른 날짜 표기(18:31, 12.18, 26/12/19 17:23, 3분 전)를 시각으로 바꾼다
function when(s) {
  s = text(s); let m;
  if ((m = s.match(/(\d+)\s*(초|분|시간|일)\s*전/))) return Date.now() - m[1] * { 초: 1e3, 분: 6e4, 시간: 36e5, 일: 864e5 }[m[2]];
  if (/T.*(Z|[+-]\d\d:?\d\d)$/.test(s)) return Date.parse(s) || 0;
  const now = new Date(), clock = s.match(/(\d{1,2}):(\d{2})/), day = s.match(/(?:(\d{2,4})[-./])?(\d{1,2})[-./](\d{1,2})/);
  if (!clock && !day) return 0;
  const d = new Date(day?.[1] ? +day[1] % 100 + 2000 : now.getFullYear(), day ? day[2] - 1 : now.getMonth(), day ? +day[3] : now.getDate(), clock ? +clock[1] : 0, clock ? +clock[2] : 0);
  if (!clock) d.setHours(12);   // 날짜만 적힌 글은 한낮으로 치고, 처음 봤을 때의 시각을 알면 그것을 쓴다(refresh)
  if (d - now > 5 * 6e4) day ? d.setFullYear(d.getFullYear() - 1) : d.setDate(d.getDate() - 1);
  return +d;
}
// 게시판 목록: 줄마다 나눈 뒤 주소, 제목, 댓글 수를 뽑고 댓글이 많은 순서로 놓는다
// next(n)은 n번째 쪽의 주소, deep은 가장 많이 읽을 쪽 수, since는 지난번에 받은 때. 지난번에 받은 글이 나올 때까지 다음 쪽을 읽는다
const board = (url, split, re, next, deep = 1) => async since => {
  const read = async u => (await get(u)).split(split).slice(1), long = Date.now() - since > DEEP_HOUR * 36e5;
  const until = r => { const s = text(pick(r ?? '', re.time)); return when(s) + (/\d:\d|전|T/.test(s) ? 0 : 12 * 36e5); };   // 날짜만 적힌 글은 그날 밤에 올라온 것으로 친다
  let part = await read(url), cut = ''; const rows = [...part];
  for (let n = 2; next && n <= deep; n++) {
    if (!long && !(until(part.at(-1)) > since)) break;
    await rest(1200);
    try { part = await read(next(n)).catch(() => rest(2500).then(() => read(next(n)))); rows.push(...part); }
    catch (e) { cut = e.message; console.error(next(n), cut); break; }
  }
  return Object.assign(rows.map(r => ({
    title: text(pick(r, re.title)),
    url: new URL(decode(pick(r, re.href)) || '/', url).href.replace(/(?<=[?&])(?:page|p|po)=\d+(?:&|$)/g, '').replace(/[?&]$/, ''),   // 몇 쪽에서 봤든 같은 글은 주소가 같게 한다
    count: num(pick(r, re.count)),
    points: re.points && num(pick(r, re.points)),
    time: when(pick(r, re.time)),
    skip: re.skip?.test(r) || !re.href.test(r),
  })).filter(x => !x.skip).sort((a, b) => b.count - a.count), { cut });
};

// home: 집 인터넷에서만 열리는 곳. GitHub 서버의 접속을 막아서(2026-12-20 시험) PC에서만 받는다
// maps: RSS에서 밀려난 기사를 채울 뉴스 목록
let popular = [];
const FAN = /^#|생일|오하|팬미팅|브평|투표|데뷔|직캠|포카|조공|드친|꼬들|막콘|첫콘|컴백/;   // X 트렌드에서 뺄 말: 해시태그(대부분 팬 응원)와 팬 활동, 날마다 나오는 놀이
const SOURCES = [
  { id: 'yna', group: 'news', name: '연합뉴스', load: rss('https://www.yna.co.kr/rss/news.xml'), maps: [3, 4, 5, 6].map(n => `https://www.yna.co.kr/news-sitemap${n}.xml`) },
  { id: 'chosun', group: 'news', name: '조선일보', load: rss('https://www.chosun.com/arc/outboundfeeds/rss/?outputType=xml'), maps: ['national', 'politics', 'economy', 'international', 'culture-life', 'opinion', 'medical', 'sports', 'entertainments'].map(x => `https://www.chosun.com/arc/outboundfeeds/news-sitemap/category/${x}/?outputType=xml`) },
  { id: 'donga', group: 'news', name: '동아일보', load: rss('https://rss.donga.com/total.xml'), maps: ['https://www.donga.com/sitemap/donga-newsmap.xml'] },
  { id: 'hani', group: 'news', name: '한겨레', load: rss('https://www.hani.co.kr/rss/'), maps: ['https://www.hani.co.kr/sitemap/latest-articles'] },
  { id: 'khan', group: 'news', name: '경향신문', load: rss('https://www.khan.co.kr/rss/rssdata/total_news.xml'), maps: ['https://www.khan.co.kr/sitemap/latest-articles.xml'] },
  { id: 'sbs', group: 'news', name: 'SBS', load: rss('https://news.sbs.co.kr/news/TopicRssFeed.do?plink=RSSREADER'), maps: ['https://news.sbs.co.kr/news/sitemap.do'] },
  { id: 'mk', group: 'news', name: '매일경제', load: rss('https://www.mk.co.kr/rss/30000001/'), maps: ['https://www.mk.co.kr/sitemap/latest-articles/'] },
  { id: 'hk', group: 'news', name: '한국경제', load: rss('https://www.hankyung.com/feed/all-news'), maps: ['https://www.hankyung.com/sitemap/latest-article.xml'] },

  { id: 'dc', group: 'community', name: '디시', load: board('https://gall.dcinside.com/board/lists/?id=dcbest', /<tr class="ub-content us-post/, {
    href: /<a href="(\/board\/view\/[^"]+)"/, title: /<\/em>((?:(?!<\/a>)[\s\S])*)<\/a>/, count: /reply_num">\[([\d,]+)/, time: /class="gall_date" title="([^"]+)"/ }, n => 'https://gall.dcinside.com/board/lists/?id=dcbest&page=' + n, 5) },
  { id: 'theqoo', home: true, group: 'community', name: '더쿠', load: board('https://theqoo.net/hot', /<tr[^>]*>/, {
    href: /class="title">\s*<a href="(\/hot\/\d+)/, title: /class="title">\s*<a [^>]*>([\s\S]*?)<\/a>/, count: /replyNum">([\d,]+)/, time: /class="time">\s*([^<]+)/, skip: /공지/ }, n => 'https://theqoo.net/hot?page=' + n, 8) },
  { id: 'arca', home: true, group: 'community', name: '아카라이브', load: board('https://arca.live/b/live', /<div class="vrow hybrid/, {
    href: /class="title hybrid-title" href="([^"]+)"/, title: /class="title hybrid-title"[^>]*>((?:(?!<\/a>|<span class="info)[\s\S])*)/, count: /comment-count">\[([\d,]+)/, time: /<time[^>]*datetime="([^"]+)"/ }, n => 'https://arca.live/b/live?p=' + n, 3) },
  { id: 'ruliweb', group: 'community', name: '루리웹', load: board('https://bbs.ruliweb.com/best/humor/now', /<tr class="table_body blocktarget/, {
    href: /class="subject_link[^"]*" href="([^"]+)"/, title: /class="text_over">([\s\S]*?)<\/(?:strong|span)>/, count: /num_reply[^>]*>\s*\(([\d,]+)/, time: /class="time">\s*(?:<input[^>]*>)?\s*([^<]+)/ }, n => 'https://bbs.ruliweb.com/best/humor/now?page=' + n, 3) },
  { id: 'clien', group: 'community', name: '클리앙', load: board('https://www.clien.net/service/board/park?od=T33', /<div class="list_item symph_row/, {
    href: /class="list_subject" href="([^"]+)"/, title: /data-role="list-title-text" title="([^"]*)"/, count: /data-comment-count=(\d+)/, time: /class="timestamp">([^<]+)/ }, n => 'https://www.clien.net/service/board/park?od=T33&po=' + (n - 1), 3) },
  { id: 'bobae', group: 'community', name: '보배드림', load: board('https://www.bobaedream.co.kr/list?code=best', /<tr itemscope/, {
    href: /class="bsubject"[^>]*href="([^"]+)"/, title: /class="bsubject"[^>]*>([\s\S]*?)<\/a>/, count: /totreply">([\d,]+)/, time: /class="date"[^>]*>([^<]+)/ }, n => 'https://www.bobaedream.co.kr/list?code=best&page=' + n, 3) },
  { id: 'inven', group: 'community', name: '인벤', load: board('https://www.inven.co.kr/board/webzine/2097?my=chu', /<tr class="/, {
    href: /class="subject-link" href="([^"]+)"/, title: /class="subject-link"[^>]*>(?:\s*<span class="category">[^<]*<\/span>)?([\s\S]*?)<\/a>/, count: /con-comment">\[([\d,]+)/, time: /class="date">([^<]+)/, skip: /class="notice/ }, n => 'https://www.inven.co.kr/board/webzine/2097?my=chu&p=' + n, 3) },
  { id: 'ou', home: true, group: 'community', name: '오늘의유머', load: board('https://www.todayhumor.co.kr/board/list.php?table=bestofbest', /<tr class="view list_tr/, {
    href: /class="subject"><a href="([^"]+)"/, title: /class="subject"><a [^>]*>([\s\S]*?)<\/a>/, count: /list_memo_count_span'>\s*\[([\d,]+)/, time: /class="date">([^<]+)/ }, n => 'https://www.todayhumor.co.kr/board/list.php?table=bestofbest&page=' + n, 3) },
  { id: 'dogdrip', group: 'community', name: '개드립', load: board('https://www.dogdrip.net/dogdrip', /<li class="ed flex[^"]*webzine/, {
    href: /<a href="([^"]+)" class="ed title-link"/, title: /class="ed title-link"[^>]*>([\s\S]*?)<\/a>/, count: /<\/a>\s*<span class="ed text-primary text-xxsmall">(\d+)/, time: /fa-clock"><\/i>\s*([^<]+)/ }, n => 'https://www.dogdrip.net/dogdrip?page=' + n, 5) },
  // 대문만 열어 둔 곳이라 대문에 나온 인기글의 제목과 반응만 가져오고, 글은 읽지 않는다
  { id: 'fmkorea', home: true, group: 'community', name: '에펨코리아', load: board('https://www.fmkorea.com/', /<li class="li\s+li_best2/, {
    href: /<h3 class="title"[^>]*>\s*<a href="([^"]+)"/, title: /class="ellipsis-target"[^>]*>([\s\S]*?)<\/span>/, count: /comment_count">\[([\d,]+)/, points: /class="count">([\d,]+)/, time: /class="regdate">([\s\S]*?)<\/span>/, skip: /li_best2_hotdeal1|href="\/hotdeal"/ }) },
  // 예비: 평소에는 받지 않고, 위 커뮤니티 가운데 쉬는 곳이 생기면 그 수만큼 차례로 대신 켠다
  { id: 'instiz', group: 'community', name: '인스티즈', backup: true, load: board('https://www.instiz.net/hot.htm', /(?=<a href="https:\/\/www\.instiz\.net\/pt\/\d+" target="_blank">)/, {
    href: /<a href="([^"]+)"/, title: /class="search_title">([\s\S]*?)<\/h3>/, count: /class="cmt2">([\d,]+)/, time: /(\d+\s*(?:분|시간) 전|\d{1,2}:\d{2})/ }) },
  { id: 'ppomppu', home: true, group: 'community', name: '뽐뿌', backup: true, load: board('https://www.ppomppu.co.kr/hot.php', /<tr[^>]*class=["']?baseList/i, {
    href: /class="baseList-title" href="([^"]+)"/, title: /class="baseList-title" >(?:<a [^>]*>)?([\s\S]*?)<\/a>/, count: /list_comment2">([\d,]+)/, time: /board_date">([^<]+)/ }) },

  { id: 'geeknews', group: 'it', name: '긱뉴스', load: async () => {
    const xml = await get('https://feeds.feedburner.com/geeknews-feed');
    return (xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? []).map(x => ({
      title: text(pick(x, /<title>([\s\S]*?)<\/title>/)), url: text(pick(x, /<link[^>]*href='([^']+)'/)).split('&utm')[0],
      time: Date.parse(pick(x, /<published>([^<]+)/)) || 0, desc: plain(pick(x, /<content[^>]*>([\s\S]*?)<\/content>/).replace(/<!\[CDATA\[|\]\]>/g, ''), text),
    }));
  } },
  // 목록 위쪽에 며칠 동안 걸려 있는 인기글(lnu popular)도 함께 읽어 큰 소식을 놓치지 않는다
  { id: 'svr', home: true, group: 'it', name: '서버포럼', load: board('https://svrforum.com/itnews', /<li class="(?:lu lddu|lnu popular)"/, {
    href: /(?:lddu|lnu)-title" href="(\/itnews\/\d+)/, title: /(?:lddu|lnu)-title"[^>]*>([\s\S]*?)<\/a>/, count: /class="lu-comment">\s*(\d+)/, points: /icon-vote">[\s\S]*?<\/span>\s*(\d+)/, time: /date-msover-date">([\s\S]{0,200}?date-msover-time">[^<]*)/ }, n => 'https://svrforum.com/itnews/page/' + n, 8) },
  // AI 소식이 국내에서 가장 빨리 모이는 곳이라 개념글을 받되, 잡담은 빼고 말머리가 "정보"인 글만 쓴다
  { id: 'dcai', group: 'it', name: '디시 특이점', load: board('https://gall.dcinside.com/mgallery/board/lists/?id=thesingularity&exception_mode=recommend', /<tr class="ub-content us-post/, {
    href: /<a href="(\/mgallery\/board\/view\/[^"]+)"/, title: /<\/em>((?:(?!<\/a>)[\s\S])*)<\/a>/, count: /reply_num">\[([\d,]+)/, points: /gall_recommend">(\d+)/, time: /class="gall_date" title="([^"]+)"/, skip: /class="gall_subject">(?!\D{0,4}정보<)/ }, n => 'https://gall.dcinside.com/mgallery/board/lists/?id=thesingularity&exception_mode=recommend&page=' + n, 8) },
  // 주말에는 하루 넘게 새 글이 없어서, 24시간 인기순(od=T33)으로 받으면 비어 있다. 그래서 최신순으로 받는다
  { id: 'cliennews', group: 'it', name: '클리앙 새소식', load: board('https://www.clien.net/service/board/news', /<div class="list_item symph_row/, {
    href: /class="list_subject" href="([^"]+)"/, title: /data-role="list-title-text" title="([^"]*)"/, count: /data-comment-count=(\d+)/, time: /class="timestamp">([^<]+)/ }) },
  { id: 'digitaltoday', group: 'it', name: '디지털투데이', load: rss('https://www.digitaltoday.co.kr/rss/allArticle.xml'), maps: ['https://www.digitaltoday.co.kr/sitemap.xml'] },
  { id: 'zdnet', group: 'it', name: '지디넷코리아', load: rss('https://zdnet.co.kr/feed'), maps: ['https://zdnet.co.kr/feed/article_list2.xml'] },
  { id: 'aitimes', group: 'it', name: 'AI타임스', load: rss('https://www.aitimes.com/rss/allArticle.xml') },
  { id: 'etnews', group: 'it', name: '전자신문', load: rss('https://rss.etnews.com/Section901.xml') },
  { id: 'hn', group: 'it', name: '해커뉴스', load: async () => {
    const base = 'https://hacker-news.firebaseio.com/v0/';
    const ids = JSON.parse(await get(base + 'topstories.json')).slice(0, 25);
    const all = await Promise.all(ids.map(i => get(`${base}item/${i}.json`).then(JSON.parse).catch(() => null)));
    return all.filter(Boolean).map(x => ({ title: text(x.title), url: x.url || `https://news.ycombinator.com/item?id=${x.id}`, count: x.descendants || 0, points: x.score || 0, time: x.time * 1000 }));
  } },

  // X에서 퍼진 AI 소식을 묶어 주는 곳. 어제와 오늘 가장 많이 퍼진 것만 쓰고, 누르면 X 원문이 열린다
  { id: 'agihunt', group: 'it', name: 'AGI Hunt', slow: true, load: async () => {
    const day = n => new Date(Date.now() + 8 * 36e5 - n * 864e5).toISOString().slice(0, 10), hot = n => get(`https://agihunt.info/api/feed?limit=40&lang=en&sort=hot&day=${day(n)}`, 60).then(t => JSON.parse(t).items);
    const all = [...await hot(1), ...await hot(0).catch(() => [])].filter(x => x.platform === 'x' && x.heat >= 40 && /^https:\/\/x\.com\//.test(x.url)).sort((a, b) => b.heat - a.heat).slice(0, 20);
    const out = [];
    for (const x of all) out.push({ title: text(x.title), ko: await translate(text(x.title)) || undefined, url: x.url, points: Math.round(x.heat), posts: x.member_count, time: Date.parse(x.published_at) || 0, desc: text(x.text) });
    return out;
  } },

  { id: 'gametoc', group: 'game', name: '게임톡', load: rss('https://www.gametoc.co.kr/rss/allArticle.xml') },
  { id: 'khgames', group: 'game', name: '경향게임스', load: rss('https://www.khgames.co.kr/rss/allArticle.xml') },
  { id: 'gamevu', group: 'game', name: '게임뷰', load: rss('https://www.gamevu.co.kr/rss/allArticle.xml') },
  { id: 'gameple', group: 'game', name: '게임플', load: rss('https://www.gameple.co.kr/rss/allArticle.xml') },
  { id: 'invennews', group: 'game', name: '인벤', load: rss('https://webzine.inven.co.kr/news/rss.php') },
  { id: 'gamemeca', group: 'game', name: '게임메카', gap: 30, load: rss('https://www.gamemeca.com/rss.php') },
  { id: 'rulinews', group: 'game', name: '루리웹', load: rss('https://bbs.ruliweb.com/news/rss') },

  { id: 'signal', group: 'search', name: '시그널', load: async () =>
  {
    const j = JSON.parse(await get('https://api.signal.bz/news/realtime'));
    const read = [...(j.articles ?? []), ...(j.naver ?? [])].map(x => ({ title: text(x.title), url: String(x.link ?? '') })).filter(x => x.title);   // 언론사별 많이 본 뉴스
    popular = read.map(x => x.title); data.read = read.filter(x => /^https?:\/\//.test(x.url));
    return j.top10.map(x => ({ title: text(x.keyword), url: search(x.keyword), state: x.state }));
  } },
  { id: 'gtrends', group: 'search', name: '구글 트렌드', load: async () => {
    const xml = await get('https://trends.google.com/trending/rss?geo=KR');
    // 구글은 한국 안에서 검색된 말을 언어와 상관없이 세므로, 검색어나 딸린 기사 제목에 한글이 있는 것만 남긴다
    const now = Date.now(), fresh = (xml.match(/<item>[\s\S]*?<\/item>/g) ?? []).filter(x => /[가-힣]/.test(x)).map(x => {
      const title = text(pick(x, /<title>([\s\S]*?)<\/title>/));
      return { title, url: search(title), volume: num(pick(x, /approx_traffic>([^<]*)/)), seen: now,
        news: (x.match(/<ht:news_item>[\s\S]*?<\/ht:news_item>/g) ?? []).map(n => ({ title: text(pick(n, /news_item_title>([\s\S]*?)</)), url: text(pick(n, /news_item_url>([\s\S]*?)</)), name: text(pick(n, /news_item_source>([\s\S]*?)</)) })).filter(n => /[가-힣]/.test(n.title) && /^https?:\/\//.test(n.url)) };
    }).sort((a, b) => b.volume - a.volume);
    // 걸러서 모자란 자리는 12시간 안에 받아 둔 검색어로 채운다
    return [...fresh, ...(data.sources.gtrends?.items ?? []).filter(x => now - x.seen < 12 * 36e5 && !fresh.some(y => y.title === x.title))];
  } },

  // X의 한국 인기 검색어를 시간마다 적어 두는 곳. 최근 6시간 동안 높이, 오래 있던 말을 앞에 둔다
  { id: 'xtrend', home: true, group: 'search', name: 'X 트렌드', load: async () => {
    const sum = new Map(), hours = [...(await get('https://trends24.in/korea/')).matchAll(/<ol class="?trend-card__list"?>([\s\S]*?)<\/ol>/g)].slice(0, 6);
    for (const [, ol] of hours) [...ol.matchAll(/class="?trend-link"?>([\s\S]*?)<\/a>/g)].forEach((m, i) => { const t = text(m[1]); sum.set(t, (sum.get(t) ?? 0) + 51 - i); });
    return [...sum].filter(([t]) => !FAN.test(t)).sort((a, b) => b[1] - a[1]).map(([title]) => ({ title, url: 'https://x.com/search?q=' + encodeURIComponent(title) }));
  } },

  { id: 'youtube', group: 'youtube', name: '유튜브', load: async () => {
    const html = (await get('https://kworb.net/youtube/trending/kr.html')).split('class="overall"')[1].split('</table>')[0];
    return [...html.matchAll(/<a href="(https:\/\/youtu\.be\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map(m => ({ title: text(m[2]), url: m[1] }));
  } },
];
function search(q) { return 'https://search.naver.com/search.naver?query=' + encodeURIComponent(q); }

// ===== 받기 =====
let data = { updated: 0, rev: 0, sources: {}, health: {}, history: {}, feed: [], groups: [], issues: [] }, loading = null, lastTry = 0, seen = Date.now();
try { const d = JSON.parse(fs.readFileSync(CACHE, 'utf8')); if (d.sources && d.feed) { data = d; twins(data.feed); } } catch {}

// 화면에 나온 적 있는 글만 요약해 준다 (아무 주소나 열게 하지 않는다)
const known = new Map(), descs = new Map();
const remember = src => { for (const [source, s] of Object.entries(src)) if (!['search'].includes(SOURCES.find(x => x.id === source)?.group)) for (const x of s.items) known.set(x.url, { title: x.title, url: x.url, source, time: x.time }); };
remember(data.sources);
for (const x of data.past ?? []) known.set(x.url, x);
for (const [u, d] of Object.entries(data.descs ?? {})) descs.set(u, d);
// 번역 서비스(MyMemory)에 이메일 주소를 알려 주면 하루 한도가 5,000자에서 50,000자로 는다. 올리지 않는 파일에서만 읽고, 파일이 없거나 비어 있으면 알려 주지 않는다.
const mail = () => { try { return (process.env.OOO_MAIL ?? fs.readFileSync(path.join(DIR, '번역 이메일.txt'), 'utf8')).match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/)?.[0] ?? ''; } catch { return ''; } };
const translate = translator(path.join(DIR, 'translate.json'), mail);
const books = library(path.join(DIR, 'articles.json'), text, translate);

// 새 목록에서 밀려난 글을 버리지 않고 모아 둔다. 목록 뒤쪽과 검색에 쓴다.
const LISTS = ['news', 'community', 'it', 'game'], groupOf = id => SOURCES.find(s => s.id === id)?.group;
const foreign = (group, title) => ['news', 'game'].includes(group) && !/[가-힣]/.test(title);   // 국내 언론사의 일본어판과 영어판
const everyUrl = () => new Set([...Object.values(data.sources).flatMap(s => s.items), ...(data.past ?? [])].map(x => x.url));
function pastOf(before, next, now) {
  const here = new Set(Object.values(next).flatMap(s => s.items.map(x => x.url))), out = new Map();
  for (const [source, s] of Object.entries(before)) if (LISTS.includes(groupOf(source)))
    for (const x of s.items) if (!here.has(x.url)) out.set(x.url, { ...x, source, time: x.time || data.history?.[x.url]?.first || s.at });
  for (const x of data.past ?? []) if (!here.has(x.url) && !out.has(x.url) && groupOf(x.source)) out.set(x.url, x);
  const left = [...out.values()].filter(x => now - x.time < KEEP_DAYS * 864e5 && !foreign(groupOf(x.source), x.title)), fresh = x => now - x.time < KEEP_ALL * 36e5;
  return [...Map.groupBy(left, x => groupOf(x.source))].flatMap(([group, list]) => {
    const worth = group === 'community' ? x => x.count ?? 0 : x => x.p ?? 0;   // p는 그 기사가 한창일 때 함께 다룬 곳의 수(settle)
    return [...list.filter(fresh), ...list.filter(x => !fresh(x)).sort((a, b) => worth(b) - worth(a) || b.time - a.time).slice(0, KEEP_MOST)];
  });
}
// 댓글이 얼마나 빨리 느는지 재려고 지난번 숫자를 기억한다
function remind(old, sources, now) {
  const out = {};
  for (const s of Object.values(sources)) for (const x of s.items) {
    if (x.count == null && x.time) continue;   // 댓글 수가 없고 시각을 아는 글(뉴스)은 적어 둘 것이 없다
    const h = old[x.url], n = x.count ?? 0;
    if (!h) { out[x.url] = { first: now, n, at: now }; continue; }
    const hours = (now - h.at) / 36e5;
    out[x.url] = hours < 1 / 6 ? h : { first: h.first, n, at: now, real: true, rate: Math.max(0, (n - h.n) / hours) };
  }
  return out;
}
// 순위가 높은 글은 미리 읽어 두어서 누르면 바로 보이게 한다
let reading = null, slowly = null, later = null, saying = null, toSend = true, sendError = '';   // later는 늦은 글, saying은 제목 번역을 기다리는 중
function readAhead() {
  if (reading) return;
  const videos = (data.sources.youtube?.items ?? []).slice(0, EXTRA_TOP).map(x => ({ item: { ...x, source: 'youtube' } }));
  const seenCat = {}, list = data.feed.filter((x, i) => { const g = groupOf(x.source); return !x.time || (!x.dup && (i < READ_AHEAD || (seenCat[g] = (seenCat[g] ?? 0) + 1) <= READ_EACH)); });   // 시각이 없는 글(한겨레)은 읽어야 시각을 안다
  const leads = data.issues.map(i => data.groups[i].items[0]);
  const texts = [...leads, ...list].filter(x => x.source !== 'fmkorea').map(item => ({ item, desc: descs.get(item.url) }));
  const times = () => { for (const x of data.feed) x.time ||= books.peek(x.url)?.time ?? 0; data.rev++; };
  const slow = t => t.item.source === 'gamemeca';   // 30초 간격을 지켜야 하는 곳이라 따로 천천히 읽는다
  const mine = data.updated; toSend = false;
  slowly ??= books.prepare(texts.filter(slow)).catch(e => console.error(e)).finally(() => { slowly = null; });
  reading = Promise.all([books.prepare(videos).then(times), books.prepare(texts.filter(t => !slow(t))).then(times), fillWords()])
    .then(() => CLOUD || data.updated !== mine || send()).catch(e => console.error(e)).finally(() => { reading = null; if (toSend) readAhead(); });   // 읽는 사이에 새로 받았으면 이어서 읽는다. 새 목록은 그 본문을 읽은 뒤에 올린다
}
// 다 읽으면 휴대폰용 사본을 올린다
async function send(again = true) {
  if (!ready() || !data.updated) return;
  const { rev, tried, loading, coming, wait, trouble, ...show } = screenData();
  const articles = Object.fromEntries([...new Set([...data.feed.map(x => x.url), ...Object.values(show.extra).flat().flatMap(x => [x.url, ...(x.more ?? []).map(n => n.url)])])].map(u => [u, books.peek(u)]).filter(x => x[1]));
  try {
    await publish({ first: brief({ ...show, articles }), data: { ...show, articles }, state: { data, articles: books.all(), words: translate.all() } }); sendError = '';
  } catch (e) {
    const late = /stale info|fetch first/.test(e.message);   // 그사이 다른 쪽에서 먼저 올렸다
    if (CLOUD) { if (late) return console.log('PC에서 먼저 올려서 건너뜀'); throw e; }
    if (late && again) { try { await catchUp(); return await send(false); } catch {} }   // 이어받은 뒤 한 번 더 올린다
    sendError = String(e.message); console.error(sendError);
  }
}
// 휴대폰에서 처음 열 때 먼저 받는 작은 사본. 앞쪽 목록과 이슈, 검색어에 딸린 글만 담고, 나머지는 뒤이어 받는 전체 사본에 있다
function brief(show) {
  const need = new Set(Object.values(show.extra).flat().flatMap(x => x.rel ?? [])), lists = {}, open = show.feed.filter(x => !x.dup);
  for (const i of show.issues) for (const x of show.groups[i].items) need.add(x.url);
  for (const x of [...open.slice(0, FIRST_ALL), ...LISTS.flatMap(g => open.filter(x => groupOf(x.source) === g).slice(0, FIRST_EACH))]) need.add(x.url);
  const feed = show.feed.filter(x => need.has(x.url)), used = new Set([...show.issues, ...feed.map(x => x.g)]);
  const read = [...show.issues.map(i => show.groups[i].items[0].url), ...open.slice(0, FIRST_READ).map(x => x.url)];
  return { ...show, part: true, feed, words: [], groups: show.groups.map((g, i) => used.has(i) ? g : 0), articles: Object.fromEntries(read.filter(u => show.articles[u]).map(u => [u, show.articles[u]])) };
}
// 휴대폰에서 시킨 업데이트가 이 PC보다 새것이면 이어받는다. 이 PC에만 있는 글은 지난 글로 남긴다.
// GitHub 서버가 뒤에서 모아 둔 글(pool)도 지난 글로 넣어 둔다. 화면에는 업데이트를 눌러 순위를 새로 매길 때 나온다.
let base = null, poolLate = false;   // 마지막 업데이트에 이미 들어간 글(GATHER), 모아 둔 글이 너무 오래됐는지
async function catchUp() {
  if (!ready()) return;
  const { state, pool } = await pull(CLOUD ? 0 : data.updated);
  if (state) {
    const old = data;
    data = { ...state.data, health: CLOUD ? state.data.health : old.health ?? {}, past: [...(state.data.past ?? []), ...(old.past ?? [])], rev: (old.rev ?? 0) + 1 };
    data.past = pastOf(old.sources, data.sources, Date.now()); twins(data.feed);
    remember(data.sources); for (const x of data.past) known.set(x.url, x);
    for (const [u, d] of Object.entries(data.descs ?? {})) descs.set(u, d);
    books.merge(state.articles); translate.merge(state.words);
  }
  base ??= everyUrl();
  if (pool) {
    const have = everyUrl(), more = pool.items.filter(x => !have.has(x.url));
    data.past = [...(data.past ?? []), ...more.map(({ desc, ...x }) => { if (desc) descs.set(x.url, desc); return x; })]; data.gathered = pool.full ?? {}; data.ran = pool.ran; for (const x of more) known.set(x.url, x);
  }
  poolLate = data.ran > 0 && Date.now() - data.ran > POOL_HOUR * 36e5;
  if (state || pool) fs.writeFileSync(CACHE, JSON.stringify(data));
}

const idle = () => !(Date.now() - data.updated < KEEP_DAYS * 864e5);   // 업데이트를 두 주 넘게 누르지 않았으면 뒤에서 모으지 않는다
const HEALTH = CLOUD ? 'cloud' : 'health';   // 잘 오는지 적어 두는 표는 PC와 GitHub 서버가 따로 쓴다
function refresh() {
  if (loading || Date.now() - lastTry < COOL_SEC * 1e3) return;
  lastTry = Date.now();
  loading = (async () => {
    if (later) await Promise.race([later, rest(30e3)]);   // 지난번에 늦게 온 글을 다 끼워 넣은 다음에 받는다
    await catchUp().catch(e => { if (CLOUD) throw e; console.error(e.message); });   // GitHub 서버는 이어받지 못하면 멈춘다. 그대로 가면 지난 글이 빠진 채로 올라간다
    if (GATHER && idle()) return;
    const before = data.sources, next = {}, health = data[HEALTH] ?? {}, away = s => CLOUD && s.home, resting = s => (health[s.id]?.fails ?? 0) >= REST_AFTER;
    const asked = SOURCES.filter(s => !s.backup && !(GATHER && (s.slow || !LISTS.includes(s.group)))), spare = SOURCES.filter(s => s.backup && !away(s)).slice(0, asked.filter(s => s.group === 'community' && (away(s) || resting(s))).length);
    const jobs = [...asked, ...spare].map(s => { const job = { s }; job.done = (async () => {
      const old = data.sources[s.id], h = health[s.id] ??= { log: '', fails: 0, at: 0 };
      const keep = error => { next[s.id] = { items: old && Date.now() - old.at < OLD_HOUR * 36e5 ? old.items : [], at: old?.at ?? 0, full: old?.full, error }; };
      if (away(s)) { keep(); return; }   // GitHub 서버를 막은 곳은 묻지 않고, PC에서 받은 글을 그대로 둔다
      if (!CLOUD && resting(s) && Date.now() - h.at < REST_MIN * 6e4) return keep(h.error);   // GitHub 서버는 가끔만 돌아서 쉬게 하지 않고 매번 묻는다
      if (s.gap && old && !old.error && Date.now() - old.at < s.gap * 1e3) { next[s.id] = old; return; }   // 사이트가 정한 간격을 지킨다
      h.at = Date.now();
      try {
        // full은 빠짐없이 받아 둔 때. 뒤쪽을 못 받았으면 그대로 두어 다음에 다시 채운다
        const since = Math.max(old?.full ?? 0, data.gathered?.[s.id] ?? 0), now = Date.now(), dup = new Set(), met = new Map((old?.items ?? []).map(x => [x.url, x.time]));
        const clean = list => list.filter(x => x.title && !foreign(s.group, x.title) && /^https?:\/\//.test(x.url) && !dup.has(x.title) && dup.add(x.title)).slice(0, 3000)
          .map(({ desc, skip, ...x }) => { if (desc) descs.set(x.url, desc); const was = met.get(x.url); x.time ||= was || books.peek(x.url)?.time || 0;
            if (was && new Date(x.time).getHours() === 12 && !(x.time % 36e5) && new Date(was).toDateString() === new Date(x.time).toDateString()) x.time = was;
            return x; });
        const got = await s.load(since), items = clean(got), more = s.maps && hole(items, since);
        if (!items.length) throw new Error('글을 찾지 못함');
        next[s.id] = { items, at: now, full: s.maps || got.cut ? since : now };
        if (more) {   // 먼저 받은 RSS는 화면에 바로 쓰고, 그사이 밀려난 기사는 뒤이어 채운다
          const { list, failed } = await listed(s.maps), times = new Map(list.map(x => [x.url, x.time])), have = new Set(items.map(x => x.url));
          for (const x of items) x.time ||= times.get(x.url) ?? 0;
          const missed = clean(list).filter(x => !have.has(x.url) && !(x.time && x.time < since - 3 * 36e5));   // 그보다 오래된 기사는 이미 받아 두었다
          next[s.id] = { items: [...items, ...missed], at: now, full: failed ? since : now, ...(failed && { hole: failed }) };
        }
        h.fails = 0; h.error = ''; h.log = (h.log + '1').slice(-50);
      } catch (e) { h.fails++; h.error = String(e.message); h.log = (h.log + '0').slice(-50); keep(h.error); }
      h.ms = Date.now() - h.at;   // 받는 데 걸린 시간. 느린 곳을 찾을 때 본다
    })().finally(() => { job.over = true; }); return job; });
    const done = Promise.all(jobs.map(j => j.done)), most = Promise.all(jobs.filter(j => !j.s.slow).map(j => j.done));
    await Promise.race([most, rest((CLOUD ? CLOUD_WAIT_SEC : WAIT_SEC) * 1e3)]);
    await Promise.race([done, rest(LATE_SEC * 1e3)]);
    const waiting = jobs.filter(j => !j.over); for (const { s } of waiting) next[s.id] ??= data.sources[s.id] ?? { items: [], at: 0 };
    const now = Date.now(), began = lastTry, fresh = () => Object.values(next).some(x => !x.error && x.at >= began) ? now : data.updated;   // 한 곳이라도 새로 왔으면 업데이트한 것으로 친다. 모두 늦으면 늦은 글을 끼워 넣을 때 다시 본다
    // 해커뉴스 제목은 한국어를 함께 보여 준다. 전에 옮긴 제목은 바로 쓰고, 처음 보는 제목은 번역에 20초 넘게 걸릴 때가 있어서 1초만 기다린 뒤 끝나는 대로 끼워 넣는다
    const talk = GATHER ? [] : [...(next.hn?.items ?? []), ...(data.past ?? []).filter(x => x.source === 'hn' && x.points >= 100 && now - x.time < 60 * 36e5)].sort((a, b) => b.points - a.points); for (const x of talk) x.ko ||= translate.had(x.title);
    let said = false; const prior = saying, korean = (async () => { await prior; for (const x of talk) x.ko ||= await translate(x.title) || undefined; })().catch(() => {}).then(() => { said = true; });
    await Promise.race([korean, rest(1000)]);
    settle({ before, next, health, now, updated: fresh(), rev: 0 });
    const again = () => { if (data.sources === next) settle({ before, next, health, now, updated: fresh(), rev: data.rev + 1 }); };
    later = waiting.length ? done.then(again).catch(e => console.error(e)).finally(() => { later = null; }) : null;   // 늦게 온 글을 끼워 넣는다
    if (!said) { const mine = saying = Promise.all([later, korean]).then(again).catch(e => console.error(e)).finally(() => { if (saying === mine) saying = null; }); }
  })().catch(e => console.error(e)).finally(() => { loading = null; });
}
// 받은 글로 순위를 매기고 저장한다
function settle({ before, next, health, now, updated, rev }) {
  const history = remind(data.history ?? {}, next, now), past = pastOf(before, next, now);
  const was = new Map([...Object.values(before).flatMap(s => s.items), ...(data.past ?? [])].filter(x => x.p).map(x => [x.url, x.p])); for (const s of Object.values(next)) for (const x of s.items) if (was.has(x.url)) x.p = Math.max(x.p ?? 0, was.get(x.url));
  data = { updated, rev, sources: next, health: data.health, cloud: data.cloud, [HEALTH]: health, history, past, gathered: data.gathered, ran: data.ran, read: data.read, words: data.words, found: data.found, descs: data.descs, ...rank({ sources: next, past, list: SOURCES.filter(s => next[s.id]), history, updated: now, popular }) };
  // 여러 곳이 함께 다룬 글이었다는 것을 적어 둔다. 오래된 글을 지울 때와 지난 글의 순서에 쓴다
  const wide = new Map(data.feed.filter(x => x.places > 1).map(x => [x.url, x.places])); for (const x of [...Object.values(next).flatMap(s => s.items), ...past]) if (wide.get(x.url) > (x.p ?? 0)) x.p = wide.get(x.url);
  if (GATHER) return;
  remember(next);
  data.descs = Object.fromEntries([...next.geeknews.items, ...(next.agihunt?.items ?? []), ...past.filter(x => ['geeknews', 'agihunt'].includes(x.source))].map(x => [x.url, descs.get(x.url) ?? data.descs?.[x.url]]).filter(x => x[1]));   // 긱뉴스와 AGI Hunt의 요점은 목록에만 있어서 함께 저장한다
  // X 트렌드는 팬 이야기가 많아서, 모아 둔 글과 이어지는 말을 앞에 세운다. 같은 이야기를 가리키는 말은 하나만 앞에 두고 나머지는 뒤로 보낸다
  const trends = next.xtrend?.items ?? [], told = [];
  for (const x of trends) { if (trends.filter(t => t.near === 0).length >= EXTRA_TOP) break; const { rel, sure } = relate(x), again = sure > 0 && told.some(t => rel.filter(u => t.includes(u)).length * 2 >= Math.min(rel.length, t.length)); x.near = !sure ? 2 : again || sure < 2 ? 1 : 0; if (sure && !again) told.push(rel); }
  trends.sort((a, b) => (a.near ?? 3) - (b.near ?? 3));   // 보여 줄 만큼 찾았으면 나머지는 견주지 않고 뒤에 둔다
  learn(); toSend = true;
  fs.writeFileSync(CACHE, JSON.stringify(data));
  readAhead();
}

// 잘 오지 않는 출처를 쉬운 말로 알려 준다
function trouble() {
  return [...(poolLate ? ['GitHub 서버가 하루 넘게 새 글을 모아 두지 못했어요.'] : []), ...(sendError ? ['휴대폰용 주소에 올리지 못했어요. 다음에 업데이트할 때 다시 올려요.'] : []), ...SOURCES.filter(s => data.sources[s.id]).flatMap(s => {
    const x = data.sources[s.id], h = data.health?.[s.id] ?? {}, newest = Math.max(0, ...x.items.map(y => y.time ?? 0));
    if (x.error) return `${s.name}: ${x.error}. ${h.fails >= REST_AFTER ? '잠시 쉬게 했고, 업데이트할 때 ' + REST_MIN + '분에 한 번까지만 다시 확인해요.' : '다음 업데이트 때 다시 받아요.'}`;
    if (x.hole) return `${s.name}: 그사이 밀려난 기사를 다 채우지 못했어요. (${x.hole})`;
    if (s.group === 'community' && newest && x.at - newest > 26 * 36e5) return `${s.name}: 하루 넘게 새 글이 없어요.`;
    return [];
  })];
}

// ===== 검색어와 관련 글 잇기 =====
// 검색어의 낱말이 제목에 얼마나 들어 있는지로 찾는다. 어디에나 나오는 말(한국, 관련)은 가볍게, 드문 말은 무겁게 친다.
const squash = t => t.toLowerCase().replace(/[^0-9a-z가-힣]/g, ''), bare = w => w.length > 2 ? w.replace(/(에서|으로|까지|부터|이|가|은|는|을|를|의|에|와|과|도|로)$/, '') : w;
const pressed = new WeakMap(), press = (x, make) => {   // 검색어마다 같은 글을 다시 다듬지 않게 기억해 둔다. all은 모두 붙인 글자, part는 낱말마다 띄운 글자
  if (!pressed.has(x)) { const s = make(x).toLowerCase(); pressed.set(x, { all: squash(s), part: ` ${s.replace(/[^0-9a-z가-힣]+/g, ' ').replace(/[a-z](?=[가-힣])|[가-힣](?=[a-z])/g, '$& ')} ` }); }
  return pressed.get(x);
};
// 세 글자까지의 짧은 말은 낱말의 첫머리에서만 찾는다(이시아가 말레이시아에 걸리지 않게). 짧은 영어는 낱말이 통째로 같아야 한다
const holds = (p, k) => k.length > 3 ? p.all.includes(k) : p.part.includes(/[가-힣]/.test(k) ? ' ' + k : ` ${k} `);
// 검색어와 기사 제목에서 다르게 적는 이름
const ALIAS = [[/그랜드 테프트 오토/g, 'gta'], [/리그 오브 레전드/g, '롤'], [/인공지능/g, 'ai']], alias = t => ALIAS.reduce((t, [a, b]) => t.replace(a, b), t);
const SURE = 0.6, MAYBE = 0.4;   // 검색어의 무게 가운데 이만큼이 제목에 있으면 관련 글, 관련 글이 셋이 안 될 때 채울 글
const VAGUE = 9, SPREAD = 40;    // 낱말의 무게를 모두 더해도 이보다 가볍거나(감사 인사), 한 낱말이 이보다 많은 글에 나오면(시장) 흔한 말로 본다
const related = new Map(); let relatedAt = '';   // 글이 바뀌기 전에는 같은 검색어를 다시 찾지 않는다
function relate(word) {
  const at = [data.updated, data.rev, data.feed.length].join('/'); if (at !== relatedAt) { related.clear(); relatedAt = at; }
  if (!related.has(word.title)) related.set(word.title, findRelated(word));
  return related.get(word.title);
}
function findRelated(word) {
  const title = alias(word.title), all = squash(title), feed = data.feed;
  const news = word.news ?? data.sources.gtrends?.items.find(x => squash(alias(x.title)) === all)?.news ?? [];   // 같은 말이 구글에도 있으면 그 기사를 쓴다
  const keys = [...new Set(title.toLowerCase().split(/[^0-9a-z가-힣]+/).map(bare).filter(w => w.length > 1))], one = keys.length < 2;
  const seen = keys.map(() => 0), marks = feed.map(x => { const p = press(x, x => `${x.title} ${x.ko ?? ''}`); return keys.map((k, i) => { const h = holds(p, k); if (h) seen[i]++; return h; }); });
  const heavy = seen.map(n => Math.max(0.3, Math.log(feed.length / (n + 1)) - 1.5)), sum = heavy.reduce((a, b) => a + b, 0) || 1, core = heavy.indexOf(Math.max(...heavy));
  // 1. 검색어가 통째로 들어 있다  2. 낱말이 거의 다 있다  3. 무거운 낱말이 있다  4. 가장 무거운 낱말만 있다. 흔한 말로만 된 검색어는 통째로 들어 있을 때만 친다
  const grade = (p, mark) => {
    if (all.length > 1 && holds(p, all)) return 1;
    const n = one || sum < VAGUE ? 0 : mark.reduce((a, h, i) => a + (h ? heavy[i] : 0), 0) / sum;
    return n >= 0.85 ? 2 : n >= SURE ? 3 : n >= MAYBE && mark[core] ? 4 : 0;
  };
  let hit = feed.map((x, i) => {
    let r = grade(press(x), marks[i]);
    if (!r && !one && sum >= VAGUE) { const s = books.peek(x.url), body = s && press(s, s => [...s.points, ...s.paras].join(' ')); if (body && keys.every(k => holds(body, k))) r = 5; }   // 5. 읽어 둔 본문에 낱말이 모두 있다
    return { x, r, i };
  }).filter(h => h.r).sort((a, b) => a.r - b.r || a.i - b.i);
  const met = new Set(), once = list => list.filter(h => h.x.t == null || (!met.has(h.x.t) && met.add(h.x.t)));   // 제목이 거의 같은 글은 하나만
  let strong = once(hit.filter(h => h.r < 4));
  // 한 낱말 검색어는 그 말이 중심인 가장 큰 이야기를 앞에 세운다. 여기저기 나오는 짧은 말이면 그 이야기나 구글이 붙여 준 기사와 닮은 글만 남긴다
  if (one && strong.length > 5) {
    const size = new Map(), mine = new Map(); for (const x of feed) if (x.g != null) size.set(x.g, (size.get(x.g) ?? 0) + 1); for (const h of hit) if (h.x.g != null) mine.set(h.x.g, (mine.get(h.x.g) ?? 0) + 1);
    const main = [...mine].filter(([g, n]) => n >= 3 && n / size.get(g) >= 0.6).sort((a, b) => b[1] - a[1])[0]?.[0], first = strong.filter(h => main != null && h.x.g === main).slice(0, 5);
    const told = news.map(n => words(n.title)), like = strong.filter(h => { const w = words(h.x.title); return told.some(t => t.filter(k => w.includes(k)).length >= 3); });
    if (all.length < 3 && strong.length > SPREAD && (news.length || first.length)) strong = news.length ? like : first;
    else strong = [...first, ...strong.filter(h => !first.includes(h))];
  }
  const rel = (strong.length >= 3 || one ? strong : [...strong, ...once(hit.filter(h => h.r > 3))]).slice(0, 10).map(h => h.x.url);
  // 모아 둔 글이 적으면 미리 밖에서 찾아 둔 글(fillWords)과 구글이 검색어에 붙여 준 기사와 많이 본 뉴스로 채운다
  const popular = (data.read ?? []).filter(x => { const p = press(x, x => x.title), r = grade(p, keys.map(k => holds(p, k))); return r && r < 4; }).map(x => ({ ...x, name: '네이트 뉴스' }));
  const more = [...(data.found?.[word.title] ?? []), ...news, ...popular].filter(n => !rel.includes(n.url)).slice(0, Math.max(0, 5 - rel.length));
  for (const n of more) if (!known.has(n.url)) known.set(n.url, { title: n.title, url: n.url, source: n.source ?? 'web', time: n.time ?? 0 });   // 이 기사들도 글 창에서 열 수 있게 한다
  return { rel, more, sure: strong.length };
}

// ===== 밖에서 찾기 =====
// 모아 둔 글에 없는 말은 빙 뉴스(RSS)와 디시 검색에서 찾는다. 찾는 말만 보내고, 같은 말은 10분 동안 다시 묻지 않는다.
const outside = new Map();
function find(q) {
  q = q.replace(/\s+/g, ' ').trim().slice(0, 60);
  const key = squash(q), hit = outside.get(key);
  if (key.length < 2) return Promise.resolve([]);
  if (hit && Date.now() - hit.at < 6e5) return hit.list;
  const list = lookOutside(q); outside.set(key, { at: Date.now(), list }); list.catch(() => outside.delete(key));
  if (outside.size > 100) outside.delete(outside.keys().next().value);
  return list;
}
async function lookOutside(q) {
  const names = [...SAME, ...(data.words ?? [])], mine = q.split(' ').map(w => ({ w, k: squash(bare(w)) })).filter(x => x.k);
  const keys = mine.map(({ k }) => [...new Set([k, ...names.filter(n => n.includes(k)).flat()])]), need = Math.min(2, keys.length);
  const hangul = mine.map(({ w }, i) => /[가-힣]/.test(w) ? w : keys[i].find(k => /^[가-힣]+$/.test(k)) ?? w).join(' ');   // Discord Phoenix는 "디스코드 피닉스"로도 찾는다
  const bing = async t => (await get('https://www.bing.com/news/search?format=rss&cc=kr&setlang=ko&q=' + encodeURIComponent(t))).match(/<item>[\s\S]*?<\/item>/g)?.map(x => ({
    title: text(pick(x, /<title>([\s\S]*?)<\/title>/)), url: new URL(decode(pick(x, /<link>([\s\S]*?)<\/link>/))).searchParams.get('url') ?? '', source: 'web',
    name: text(pick(x, /<News:Source>([\s\S]*?)<\/News:Source>/)).replace(/ on MSN$/, ''), time: Date.parse(pick(x, /<pubDate>([^<]+)/)) || 0, desc: text(pick(x, /<description>([\s\S]*?)<\/description>/)) })) ?? [];
  const dc = async t => (await get('https://search.dcinside.com/post/sort/accuracy/q/' + encodeURIComponent(t).replace(/%/g, '.'))).split('class="sch_result_list"')[1]?.split('</ul>')[0].split('<li>').slice(1).map(x => ({
    title: text(pick(x, /class="tit_txt">([\s\S]*?)<\/a>/).replace(/<\/?b>/g, '')), url: decode(pick(x, /<a href="(https:\/\/gall\.dcinside\.com\/[^"]+)"/)), source: 'dc', name: '디시', time: when(pick(x, /class="date_time">([^<]+)/)) })) ?? [];
  const got = await Promise.allSettled([bing(hangul), ...(hangul !== q ? [bing(q)] : []), dc(hangul)]);
  if (got.every(r => r.status === 'rejected')) throw got[0].reason;
  const met = new Set(), room = { web: 14, dc: 8 };
  const list = got.flatMap(r => r.value ?? []).map(x => { const hay = squash(x.title + (x.desc ?? '')); return { ...x, n: keys.filter(k => k.some(w => hay.includes(w))).length }; })
    .filter(x => x.title && /^https?:\/\//.test(x.url) && x.n >= need && Date.now() - x.time < 365 * 864e5)
    .sort((a, b) => /[가-힣]/.test(b.title) - /[가-힣]/.test(a.title) || b.n - a.n || /msn\.com/.test(a.url) - /msn\.com/.test(b.url) || b.time - a.time)
    .filter(x => { const t = squash(x.title); return !met.has(t) && met.add(t) && room[x.source]-- > 0; });
  return list.map(({ desc, n, ...x }) => { if (!known.has(x.url)) known.set(x.url, x); if (desc) descs.set(x.url, desc); return x; });
}
// 관련 글이 하나도 없는 실시간 검색어는 밖에서 미리 찾아 둔다. 휴대폰에서도 보인다.
async function fillWords() {
  const words = SOURCES.filter(s => s.group === 'search').flatMap(s => (data.sources[s.id]?.items ?? []).slice(0, EXTRA_TOP)), old = data.found ?? {}, found = {};
  for (const x of words) {
    if (old[x.title]) { found[x.title] = old[x.title]; continue; }
    const r = relate(x); if (r.rel.length || r.more.length || found[x.title]) continue;
    const list = (await find(x.title).catch(() => [])).slice(0, 6); if (list.length) found[x.title] = list;
    await new Promise(r => setTimeout(r, 1200));
  }
  data.found = found; data.rev++;
  fs.writeFileSync(CACHE, JSON.stringify(data));
  await books.prepare(Object.values(found).flat().map(item => ({ item, desc: descs.get(item.url) })));
}

// ===== 영어와 한글 이름 잇기 =====
// 검색할 때 "Skydive"와 "스카이다이브"를 같은 말로 본다. 자주 쓰는 이름은 rank.mjs의 SAME에 적어 두고, 나머지는 기사에 "스카이다이브(Skydive)"처럼 함께 적힌 것을 모은다.
const SOUND = { ㄱ: 'gkcq', ㄲ: 'gkc', ㄴ: 'nk', ㄷ: 'dt', ㄸ: 'dt', ㄹ: 'rl', ㅁ: 'm', ㅂ: 'bv', ㅃ: 'bp', ㅅ: 'sc', ㅆ: 'sc', ㅇ: 'aeiouyw', ㅈ: 'jzg', ㅉ: 'jz', ㅊ: 'ct', ㅋ: 'ckqx', ㅌ: 't', ㅍ: 'pf', ㅎ: 'hfw' };
const FIRST = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'];
function learn() {
  const met = new Map((data.words ?? []).map(w => [w[0], w]));
  for (const t of [...books.texts(), ...descs.values(), ...data.feed.map(x => x.title)])
    for (const [, ko, en] of t.matchAll(/([가-힣]{2,12})['’"”]?\s?\(([A-Za-z]{4,20})\)/g)) {
      const k = en.toLowerCase();
      if (en === en.toUpperCase() || met.has(k) || !SOUND[FIRST[(ko.charCodeAt(0) - 0xac00) / 588 | 0]].includes(k[0])) continue;   // 첫소리가 다르면 소리를 옮긴 이름이 아니다
      met.set(k, [k, ko]);
    }
  data.words = [...met.values()].slice(-2000);
}

// ===== 화면 보내기 =====
function screenData() {
  const inFeed = new Set(data.feed.map(x => x.source)), live = SOURCES.filter(s => data.sources[s.id]?.items.length || inFeed.has(s.id));
  const extra = Object.fromEntries(live.filter(s => ['search', 'youtube'].includes(s.group)).map(s => [s.id, data.sources[s.id].items.slice(0, EXTRA_TOP).map(({ news, ...x }) => s.group === 'search' ? { ...x, ...relate({ ...x, news }) } : x)]));
  return { updated: data.updated, rev: data.rev, feed: data.feed, groups: data.groups, issues: data.issues, extra, words: [...SAME, ...(data.words ?? [])], trouble: trouble(), tried: lastTry > 0, loading: !!loading, coming: !!(later || saying), wait: Math.max(0, Math.ceil(COOL_SEC - (Date.now() - lastTry) / 1e3)), list: live.map(({ id, group, name }) => ({ id, group, name })) };
}
const server = http.createServer(async (req, res) => {
  const send = (code, type, body) => { res.writeHead(code, { 'content-type': type.startsWith('image/') ? type : type + '; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(body); };
  if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host)) return send(403, 'text/plain', '');
  seen = Date.now();
  if (req.url === '/') return send(200, 'text/html', fs.readFileSync(path.join(DIR, 'index.html')));
  if (req.url.startsWith('/image?')) {   // 미리 읽은 글의 대표 사진만, 이 화면에서 부를 때만 준다
    const shot = req.headers['sec-fetch-site'] === 'same-origin' && books.peek(new URL(req.url, 'http://x').searchParams.get('u'))?.image;
    const got = shot && await pictureBytes(shot.url).catch(() => null);
    return got ? send(200, got.type, got.buf) : send(404, 'text/plain', '');
  }
  // 다른 사이트가 몰래 부르지 못하게, 이 화면이 붙이는 표시가 있어야만 답한다
  if (req.headers['x-board'] !== '1') return send(404, 'text/plain', '');
  if (req.url.startsWith('/article?')) {
    const item = known.get(new URL(req.url, 'http://x').searchParams.get('u'));
    if (!item) return send(404, 'application/json', '{}');
    const got = await books.load(item, descs.get(item.url)).catch(() => ({ points: [], paras: [], note: '글을 읽지 못했어요.' }));
    return send(200, 'application/json', JSON.stringify(got));
  }
  if (req.url.startsWith('/find?')) {
    const list = await find(new URL(req.url, 'http://x').searchParams.get('q') ?? '').catch(() => null);
    return send(list ? 200 : 502, 'application/json', JSON.stringify(list ?? []));
  }
  if (req.url === '/data' || req.url === '/refresh') {
    if (req.url === '/refresh') refresh();   // 저절로 받지 않고, 업데이트를 눌렀을 때만 받는다
    return send(200, 'application/json', JSON.stringify(screenData()));
  }
  send(404, 'text/plain', '');
});
// 준비가 끝난 뒤에 브라우저를 연다. 이미 켜져 있으면 화면만 열고 끝낸다.
const show = () => process.argv.includes('--open') && spawn('explorer.exe', [`http://127.0.0.1:${PORT}/`], { detached: true, stdio: 'ignore' }).unref();
server.on('error', e => { if (e.code === 'EADDRINUSE') show(); process.exitCode = 1; clearInterval(quit); });
let quit;
if (!CLOUD) {
  server.listen(PORT, '127.0.0.1', async () => { show(); await keepVersion().catch(e => console.error(e.message)); await catchUp().catch(e => console.error(e.message)); if (!loading) readAhead(); });
  // 1분마다 재던 시계가 3분 넘게 건너뛰었으면 PC가 절전했다가 깬 것이다. 화면은 그대로 열려 있으므로 그때부터 다시 잰다
  let tick = Date.now();
  quit = setInterval(() => { const now = Date.now(); if (now - tick > 3 * 60e3) seen = now; tick = now; if (now - seen > QUIT_MIN * 60e3) process.exit(0); }, 60e3);
} else if (GATHER) {
  // GitHub 서버가 하루 네 번: 이어받기 → 새로 받기 → 마지막 업데이트에 없는 글만 따로 올리기. 화면과 순위는 바꾸지 않는다.
  // 못 받으면 조금 쉬었다가 세 번까지 해 보고, 그래도 안 되면 다음 차례에 채운다. 실패로 끝내면 GitHub이 그때마다 메일을 보내므로 까닭만 실행 기록에 남긴다.
  const start = Date.now(), sec = () => Math.round((Date.now() - start) / 1e3) + '초';
  for (let n = 1; ; n++) try {
    refresh(); await loading;
    if (!base) throw new Error('올려 둔 글을 이어받지 못함');
    if (later) await Promise.race([later, rest(GATHER_SEC * 1e3)]);
    if (!(data.updated > start) && !idle()) throw new Error('새로 받지 못함');   // 쉬는 중이면 모아 둔 것을 그대로 다시 올려 돌았다는 표시(ran)만 남긴다
    const mine = SOURCES.filter(s => LISTS.includes(s.group)), got = [...mine.flatMap(s => (data.sources[s.id]?.items ?? []).map(x => ({ ...x, source: s.id }))), ...data.past].filter(x => !base.has(x.url));
    const full = Object.fromEntries(mine.map(s => [s.id, Math.max(data.gathered?.[s.id] ?? 0, data.sources[s.id]?.full ?? 0)]).filter(x => x[1]));
    await pushPool({ ran: start, full, items: got.map(({ source, title, url, time, count, points, p }) => ({ source, title, url, time: time || data.history[url]?.first || start, count, points, p, desc: source === 'geeknews' ? descs.get(url) : undefined })) });
    console.log(idle() ? '두 주 넘게 업데이트가 없어 쉼' : '모아 두기', sec(), got.length + '개', '못 받은 출처', mine.filter(s => data.sources[s.id]?.error).length + '곳'); break;
  } catch (e) {
    console.log(`::warning::${n}번째 ${sec()} ${e.message}`);
    if (n > 2 || Date.now() - start > 150e3) break;
    await rest(45e3);
  }
  process.exit(0);
} else {
  // GitHub 서버: 이어받기 → 새로 받기 → 목록 올리기(휴대폰은 여기서 바로 받는다) → 본문 읽기(정해 둔 시간까지) → 다시 올리기. 실행 기록은 누구나 볼 수 있으므로 글 내용은 찍지 않는다.
  const start = Date.now(), sec = () => Math.round((Date.now() - start) / 1e3) + '초';
  try {
    refresh(); await loading; if (later && !(data.updated > start)) await Promise.race([later, rest(CLOUD_LATE_SEC * 1e3)]);   // 여기서는 모든 곳의 답이 늦을 때가 있다
    console.log('받기', sec(), '출처', Object.values(data.sources).filter(s => s.at > start).length + '곳');
    if (!(data.updated > start)) throw new Error('새로 받지 못함');
    await send(); console.log('목록 올리기', sec());
    const by = Date.now() + CLOUD_READ_SEC * 1e3;
    if (later) { await Promise.race([later, rest(CLOUD_LATE_SEC * 1e3)]); console.log('늦은 출처까지', sec(), Object.values(data.sources).filter(s => s.at > start && !s.error).length + '곳'); }
    for (const end = Math.max(by, Date.now() + 20e3); (reading || saying) && Date.now() < end;) await rest(300);
    console.log('읽기', sec()); await send(); console.log('올리기', sec());
    process.exit(0);
  } catch (e) { console.error(e.message); process.exit(1); }
}
