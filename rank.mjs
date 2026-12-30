// 순위 매기기: 중요도(여러 곳이 다룸) + 급상승(댓글이 느는 속도, 실시간 검색어) + 인기(댓글, 추천, 많이 본 뉴스)
const JOSA = /(에서는|으로는|에게서|이라고|라고|이라는|라는|에서|에게|으로|까지|부터|보다|처럼|이나|은|는|이|가|을|를|의|에|와|과|도|로|만)$/;
const STOP = new Set('단독 속보 종합 포토 영상 사진 오늘 내일 어제 지금 결국 이유 근황 공개 발표 논란 관련 대한 위해 통해 대해 있는 없는 하는 했다 한다 된다 됐다 이런 그냥 진짜 정말 사람 우리 한국 올해 내년 최근 이번 다시 모두 함께 첫날 위한 따른 이후 최대 최고 최초 기자 뉴스 인터뷰 출시 비공개 전환 모델 점수 확대 시작 추진 확인 새로 가능 이상 이하 절반 하나 vs ai jpg gif mp4 the and for with 억원 만원 만에 지난달 지난해 이날 당시 가운데'.split(' '));
const DOC = /(보고|경찰|소방|계약|신청|확인|교과|진술|청구|성명|증명|안내|설명|지침|의향|제안|합의|판결|각|유|독|부|순|비|조|문|원|명|투|답|이력|견적|영수|사유|시방|명세|해설)서$/;   // 끝의 "서"가 조사(국회서)가 아니라 말의 일부인 것
// 영어와 한글로 적은 같은 이름. 같은 소식을 묶을 때와 검색할 때 쓴다 (앞의 둘째 이름으로 통일한다)
export const SAME = [['openai', '오픈ai', '오픈에이아이'], ['chatgpt', '챗gpt', '챗지피티'], ['anthropic', '앤트로픽', '앤스로픽', '엔트로픽'], ['claude', '클로드'], ['gemini', '제미나이', '제미니'], ['grok', '그록'], ['deepseek', '딥시크'], ['skydive', '스카이다이브'],
  ['google', '구글'], ['apple', '애플'], ['microsoft', '마이크로소프트'], ['nvidia', '엔비디아'], ['amazon', '아마존'], ['tesla', '테슬라'], ['samsung', '삼성'], ['intel', '인텔'], ['netflix', '넷플릭스'], ['youtube', '유튜브'], ['tiktok', '틱톡'],
  ['discord', '디스코드'], ['phoenix', '피닉스'], ['telegram', '텔레그램'], ['github', '깃허브'], ['windows', '윈도우', '윈도'], ['linux', '리눅스'], ['android', '안드로이드'], ['iphone', '아이폰'], ['macbook', '맥북'], ['chrome', '크롬'],
  ['steam', '스팀'], ['nintendo', '닌텐도'], ['switch', '스위치'], ['xbox', '엑스박스'], ['playstation', '플레이스테이션'], ['blizzard', '블리자드'], ['keyboard', '키보드'], ['password', '비밀번호', '비번'], ['keystroke', '타건']];
const NAME = new Map(SAME.flatMap(([en, ko, ...more]) => [en, ko, ...more].map(x => [x, ko]))), NAMES = new RegExp([...NAME.keys()].sort((a, b) => b.length - a.length).map(x => /^[a-z]/.test(x) ? `(?<![a-z])${x}(?![a-z])` : x).join('|'), 'g');
// 제목에서 줄여 쓰는 말과 한자를 풀어서, 표기가 달라도 같은 말로 본다 (美 → 미국, 한은 → 한국은행)
const HAN = { 美: '미국', 日: '일본', 中: '중국', 北: '북한', 英: '영국', 獨: '독일', 佛: '프랑스', 韓: '한국', 臺: '대만', 印: '인도', 與: '여당', 野: '야당', 檢: '검찰', 警: '경찰', 靑: '청와대', 銀: '은행', 軍: '군' };
const SHORT = [[/국힘/g, '국민의힘'], [/한은(?=[\s,“"'‘…·→]|$)/g, '한국은행'], [/(?<=^|\s)미(?=[,\s·])/g, '미국'], [/(?<=^|\s)북(?=[,\s])/g, '북한'], [/헌소(?=[\s,]|$)/g, '헌법소원'], [/공정위/g, '공정거래위'], [/삼전(?=[\s,])/g, '삼성전자']];
const memo = new Map();   // 같은 제목을 여러 번 다듬지 않게 기억해 둔다
export function words(title) {
  if (memo.has(title)) return memo.get(title);
  if (memo.size > 60000) memo.clear();
  const w = split(title); memo.set(title, w); return w;
}
function split(title) {
  let t = title.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').toLowerCase().replace(/[美日中北英獨佛韓臺印與野檢警靑銀軍]/g, c => ' ' + HAN[c] + ' ');
  for (const [re, to] of SHORT) t = t.replace(re, to);
  t = t.replace(NAMES, x => NAME.get(x));
  const cut = t.split(/[^0-9a-z가-힣]+|(?<=[a-z])(?=[가-힣])|(?<=[가-힣])(?=[a-z])/);   // AI에이전트는 AI와 에이전트로 나눈다
  return [...new Set(cut.map(w => w.length < 3 ? w : /서$/.test(w) && !DOC.test(w) ? w.slice(0, -1) : w.replace(JOSA, '')))].filter(w => w.length >= 2 && !/^\d+\D?$/.test(w) && !STOP.has(w));
}

// ===== 설정: 점수 비중 =====
const WEIGHT = { importance: 40, surge: 25, popular: 25, fresh: 10 };

// IT 이슈의 종류. 앞에 있는 것부터 맞춰 보고, 맞으면 점수를 더하고 "왜 이슈인지"에 쓴다.
const IT_TYPES = [
  [/해킹|해커|취약점|유출|탈취|악성|랜섬|사이드.?채널|도청|백도어|피싱|exploit|vulnerab|hack(ed|ing|ers?)\b|breach|\bleak|\bCVE|backdoor|malware|side.?channel/i, 16, '보안 문제를 다뤄요'],
  [/실험|복원|해독|역공학|분석해 ?보니|재현|reverse.?engineer|experiment|recover|reconstruct|decipher/i, 14, '기술 실험이나 분석 결과를 다뤄요'],
  [/재작성|다시 작성|갈아엎|마이그레이션|아키텍처|커널|컴파일러|러스트|\bRust\b|rewr(ite|ote|itten)|rebuil[dt]|migrat|architecture|\bkernel|compiler|\d+배 (빠|높|향상|개선)|\d+x faster|성능/i, 14, '기술 구조나 성능의 큰 변화를 다뤄요'],
  [/논란|소송|금지|규제|비판|반발|퇴출|중단|폐쇄|해고|사임|독점|lawsuit|\bsued?\b|\bban(s|ned)?\b|shut(s|ting)? ?down|layoff|controvers|antitrust/i, 11, '논란이나 업계에 미칠 영향을 다뤄요'],
  [/시총|시가총액|상장|주가|투자 유치|인수|합병|실적|\bIPO\b|acqui(re|res|red|sition)|valuation|market cap/i, 11, '업계 판도와 돈의 흐름을 다뤄요'],
  [/(GPT|챗GPT|클로드|Claude|제미나이|Gemini|젬마|Gemma|라마|Llama|딥시크|DeepSeek|그록|Grok|키미|큐원|Qwen|오픈AI|OpenAI|앤트로픽|Anthropic|구글|Google|메타|애플|Apple|엔비디아|Nvidia|마이크로소프트|Microsoft).*(공개|출시|발표|확대|도입|돌파|release|launch|announc|introduc|\d\.\d)/i, 11, '주요 기업의 새 모델이나 제품 소식이에요'],
  [/오픈소스|오픈 소스|open.?sourc|깃허브|GitHub|\bGit\b|리눅스|Linux/i, 8, '오픈소스와 개발 도구 소식이에요'],
];
const IT_WORD = /AI|인공지능|소프트웨어|반도체|칩|클라우드|데이터|보안|해킹|앱|스마트폰|아이폰|갤럭시|로봇|양자|개발자|코딩|오픈|모델|서버|네트워크|통신|플랫폼|GPU|메모리|구글|애플|메타|MS|마이크로소프트|엔비디아|앤트로픽|챗GPT|클로드|제미나이|디지털|인터넷|웹|사이버|테크|IT/i;
const PR = /MOU|업무 ?협약|협약|협력 체결|수상|선정|개최|참가|세미나|모집|교육생|후원|기부|봉사|취임|임명식|할인|프로모션|박람회|간담회|기념행사|사전등록|이벤트 (진행|실시)|\[포토\]|\[인사\]|\[부고\]|중간순위|오늘의 (운세|날씨)/;

// 최신순에서 뺄 커뮤니티 글: 낚시성·노출 글, 감탄사뿐인 글, 질문이나 링크만 던진 글
const CHATTER = /^\W*(ㅇㅎ|ㅎㅂ|후방|약후|질문|잡담|출첵|인증)|ㅇㅎ\)|\[?(ㅇㅎ|ㅎㅂ)\]?|https?:|^[ㄱ-ㅎㅏ-ㅣ\s.,!?~^;]+$/;
const thin = t => t.replace(/^\s*\[[^\]]*\]\s*/, '').replace(/\.?(jpe?g|png|gif|mp4|webp|jpgif)\b/gi, '').replace(/[^0-9a-z가-힣]/gi, '').length < 7;
const UNKNOWN = 6;         // 올라온 시각을 모르는 글은 처음 본 때보다 이만큼(시간) 전에 올라온 것으로 친다
const MIN_REPLY = 15;   // 최신순에 나오려면 필요한 댓글 수 (막 올라온 글은 댓글이 느는 속도로 대신 본다)

// ===== 지금 뜨는 정도 (랭킹 점수에만 쓴다. 기준.md에도 같은 내용을 적어 둔다) =====
// 세 신호를 0~1로 바꿔 가장 센 것에 나머지의 30%를 더하고, 글이 오래될수록 줄인다
const HOT_REPLY = 300;       // 한 시간에 댓글이 이만큼 늘면 속도 만점
const HOT_PLACES = 6;        // 6시간 안에 이만큼의 곳에서 다루면 확산 만점
const HOT_HALF = 3;          // 몇 시간마다 점수가 반으로 줄지
function surgeOf({ perHour, places, keyword, age }) {
  const s = [Math.sqrt(perHour / HOT_REPLY), (places - 1) / (HOT_PLACES - 1), keyword].map(clip).sort((a, b) => b - a);
  return clip(s[0] + 0.3 * (s[1] + s[2])) * 0.5 ** (age / HOT_HALF);
}

const clip = x => Math.max(0, Math.min(1, x));
const median = a => a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0;
const flat = t => t.toLowerCase().replace(/[^0-9a-z가-힣]/g, '');
const same = (a, b) => { let n = 0; for (const w of a) if (b.includes(w)) n++; return n / (a.length + b.length - n || 1); };

// 앞에 나온 글 가운데 제목이 같거나 낱말이 많이 겹치는(least 이상) 것이 있는지 색인으로 빨리 찾는다
function told() {
  const flats = new Set(), by = new Map();
  return {
    has(x, least) {
      if (flats.has(x.f)) return true;
      if (x.w.length < 3) return false;
      const both = new Map();
      for (const w of x.w) for (const y of by.get(w) ?? []) { const n = (both.get(y) ?? 0) + 1; if (n / (x.w.length + y.w.length - n) >= least) return true; both.set(y, n); }
      return false;
    },
    add(x) { flats.add(x.f); for (const w of x.w) by.has(w) ? by.get(w).push(x) : by.set(w, [x]); },
  };
}

// ===== 같은 이슈 묶기 =====
// 드문 낱말(사람, 지명, 회사 이름)이 겹칠수록 닮은 제목으로 치고, 어디에나 나오는 낱말은 가볍게 본다.
// 닮은 글부터 차례로 합치되, 묶음 전체의 평균이 닮았을 때만 합쳐서 꼬리를 물고 다른 이야기로 번지지 않게 한다.
const PAIR = 0.3;            // 두 제목이 이만큼 닮으면 한 이야기인지 따져 본다 (0~1)
const PAIR_TWO = 0.46;       // 겹친 낱말이 둘뿐이면 이만큼은 닮아야 한다
const JOIN = 0.22;           // 묶음끼리 합칠 때 글들의 평균이 이만큼은 닮아야 한다
const SAME_TOPIC = 0.9;     // 같은 큰 이야기에서 갈라진 묶음은 하나 늘 때마다 랭킹 점수를 이만큼 곱해 낮춘다
const TOPIC = 0.16;          // 묶음끼리 이만큼 닮으면 같은 큰 이야기로 보고, 이슈 칸에는 하나만 올린다
const dot = (a, b) => { if (a.size > b.size) [a, b] = [b, a]; let n = 0; for (const [w, v] of a) n += v * (b.get(w) ?? 0); return n; };
const count = lists => { const m = new Map(); for (const l of lists) for (const w of l) m.set(w, (m.get(w) ?? 0) + 1); return m; };
function cluster(items, groupOf) {
  // 붙여 쓴 말(탄핵규탄)은 다른 제목에서 따로 쓰인 말(탄핵, 규탄)로 나눈다
  const known = count(items.map(x => x.w)), memo = new Map(), parts = w => {
    if (w.length < 4 || !/^[가-힣]+$/.test(w)) return [w];
    if (!memo.has(w)) { let best = [w], top = 2; for (let i = 2; i <= w.length - 2; i++) { const n = Math.min(known.get(w.slice(0, i)) ?? 0, known.get(w.slice(i)) ?? 0); if (n > top) { top = n; best = [w.slice(0, i), w.slice(i)]; } } memo.set(w, best); }
    return memo.get(w);
  };
  const N = items.length, sets = items.map(x => [...new Set(x.w.flatMap(parts))].filter(w => !STOP.has(w))), seen = count(sets), rare = w => Math.max(0.3, Math.log(N / seen.get(w)) - 1.5) * (seen.get(w) > 1 ? 1 : 0.7);
  const vec = sets.map(s => { const len = Math.sqrt(s.reduce((a, w) => a + rare(w) ** 2, 0)) || 1; return new Map(s.map(w => [w, rare(w) / len])); }), at = new Map();
  sets.forEach((s, i) => { for (const w of s) if (seen.get(w) > 1 && seen.get(w) <= N * 0.06) at.has(w) ? at.get(w).push(i) : at.set(w, [i]); });
  const pairs = [];
  for (let i = 0; i < N; i++) {
    const near = new Map(), both = new Map();
    for (const [w, v] of vec[i]) for (const j of at.get(w) ?? []) if (j > i) { near.set(j, (near.get(j) ?? 0) + v * vec[j].get(w)); both.set(j, (both.get(j) ?? 0) + 1); }
    for (const [j, d] of near) if (both.get(j) > 1 && d >= (both.get(j) === 2 ? PAIR_TWO : PAIR)) pairs.push([d, i, j]);
  }
  const own = items.map((_, i) => i), sum = vec.map(v => new Map(v)), mine = items.map((_, i) => [i]), top = i => { while (own[i] !== i) i = own[i] = own[own[i]]; return i; };
  for (const [, i, j] of pairs.sort((a, b) => b[0] - a[0])) {
    let a = top(i), b = top(j); if (a === b) continue;
    if (sum[a].size < sum[b].size) [a, b] = [b, a];
    if (dot(sum[a], sum[b]) < JOIN * mine[a].length * mine[b].length) continue;
    for (const [w, v] of sum[b]) sum[a].set(w, (sum[a].get(w) ?? 0) + v);
    mine[a].push(...mine[b]); own[b] = a;
  }
  const out = [];
  for (let i = 0; i < N; i++) if (own[i] === i && mine[i].length > 1) {
    // 묶음의 다른 글들과 동떨어진 글은 뺀다. 가운데에 가깝고 군말이 없는 기사를 대표로 세운다
    const all = mine[i].map(k => ({ x: items[k], fit: (dot(vec[k], sum[i]) - 1) / (mine[i].length - 1) })).sort((a, b) => b.fit - a.fit), mid = all[all.length >> 1].fit;
    const list = all.filter(l => l.fit >= Math.max(0.2, mid * 0.55)), sources = [...new Set(list.map(l => l.x.source))]; if (sources.length < 2) continue;
    for (const l of list) l.fit += (groupOf(l.x.source) !== 'community' ? 0.3 : 0) - (/^\W*[\[<(〈【]|\[[^\]]*\]\s*$/.test(l.x.title) ? 0.15 : 0) - (l.x.title.length > 48 ? 0.05 : 0);
    const met = new Set(), first = [], rest = [];   // 한 곳의 글이 몰리지 않게 한 곳에서 하나씩 먼저 놓는다
    for (const { x, fit } of list.sort((a, b) => b.fit - a.fit)) x.fit = fit, (met.has(x.source) ? rest : (met.add(x.source), first)).push(x);
    const len = Math.sqrt(dot(sum[i], sum[i]));
    out.push({ items: [...first, ...rest], news: sources.filter(s => groupOf(s) !== 'community').length, community: sources.filter(s => groupOf(s) === 'community').length, sum: new Map([...sum[i]].map(([w, v]) => [w, v / len])) });
  }
  return out;
}

// 제목이 같거나 거의 같은 글에 같은 번호(t)를 붙인다. 화면에서는 번호마다 맨 앞의 글 하나만 보여 준다.
// 두 글자씩 잘라 겹치는 비율로 비교하고, 날짜나 버전처럼 숫자가 서로 다르면 다른 글로 본다.
const TWIN = 0.66, TWIN_HOME = 0.7;   // 얼마나 겹치면 같은 글로 볼지 (다른 곳의 글끼리, 같은 곳의 글끼리)
export function twins(feed) {
  const exact = new Map(), index = new Map(), reps = [];
  for (const x of feed) {
    delete x.t;
    const title = (x.ko || x.title).toLowerCase().replace(/\[[^\]]*\]/g, ' ').replace(/\.?(jpe?g|png|gif|mp4|webp|jpgif)(?![a-z])/g, ' '), f = flat(title);
    if (f.length < 5) continue;
    const pair = new Set(); for (let i = 0; i < f.length - 1; i++) pair.add(f.slice(i, i + 2));
    const me = { x, pair, nums: new Set(title.match(/\d+(?:[.,]\d+)*/g)), n: reps.length, size: 0 }, ws = words(title); me.size = ws.length;
    const near = y => {
      let n = 0; for (const p of pair) if (y.pair.has(p)) n++;
      const small = Math.min(pair.size, y.pair.size), all = n / (pair.size + y.pair.size - n), home = x.source === y.x.source;
      if (!(all >= (home ? TWIN_HOME : TWIN) || (!home && small >= 10 && n / small >= 0.9 && all >= 0.45))) return false;   // 뒤에 말이 더 붙은 제목도 같은 글로 본다
      const [a, b] = me.nums.size < y.nums.size ? [me.nums, y.nums] : [y.nums, me.nums];
      return [...a].every(v => b.has(v));
    };
    const met = new Map(); if (!exact.has(f)) for (const w of ws) for (const y of index.get(w) ?? []) met.set(y, (met.get(y) ?? 0) + 1);
    const hit = exact.get(f) ?? [...met].filter(([y, n]) => n * 3 >= Math.min(ws.length, y.size)).map(m => m[0]).sort((a, b) => a.n - b.n).find(near);   // 낱말이 셋 가운데 하나는 겹치는 글끼리만 글자를 견주어 본다
    if (hit) { hit.x.t = x.t = hit.n; exact.set(f, hit); continue; }
    reps.push(me); exact.set(f, me);
    for (const w of ws) index.has(w) ? index.get(w).push(me) : index.set(w, [me]);
  }
  return feed;
}

// 이슈 칸에는 지금 가장 여러 곳이 다루는 것부터 넷을 올린다. 곳마다 마지막으로 다룬 글이 12시간 지날 때마다 절반으로 친다.
// 같은 큰 이야기(대학마다 따로 묶인 학생총회 소식 등)는 하나만 올린다.
function leading(groups, now) {
  const heat = g => { const last = new Map(); for (const x of g.items) last.set(x.source, Math.max(last.get(x.source) ?? 0, x.at)); return [...last.values()].reduce((n, at) => n + 0.5 ** (Math.max(0, now - at) / 36e5 / 12), 0); };
  const out = [];
  for (const { i, g } of groups.map((g, i) => ({ i, g, h: heat(g) })).filter(x => x.g.news + x.g.community >= 3).sort((a, b) => b.h - a.h)) { if (out.length === 4) break; if (!out.some(j => dot(groups[j].sum, g.sum) >= TOPIC)) out.push(i); }
  return out;
}

export function rank({ sources, past = [], list, history, updated, popular }) {
  const now = updated, info = Object.fromEntries(list.map(s => [s.id, s])), groupOf = id => info[id].group;
  const all = [...list.filter(s => ['news', 'community', 'it', 'game'].includes(s.group)).flatMap(s => {
    const all = sources[s.id]?.items ?? [], mid = median(all.map(x => x.count ?? 0));
    return all.map(x => ({ ...x, source: s.id, w: words(x.ko || x.title), f: flat(x.title), mid, at: x.time || (history[x.url]?.first || now) - UNKNOWN * 36e5 }));
  }), ...past.filter(x => info[x.source]).map(x => ({ ...x, w: words(x.ko || x.title), f: flat(x.title), mid: 20, at: x.time }))];
  // 하루 반(IT는 이틀 반)이 지난 글은 순위를 다투지 않고 목록 뒤쪽에 따로 세운다
  const recent = x => now - x.at < (groupOf(x.source) === 'it' ? 60 : 36) * 36e5;
  const items = all.filter(recent), older = all.filter(x => !recent(x));

  const trend = [...(sources.signal?.items ?? []), ...(sources.gtrends?.items ?? [])].map((x, i) => ({ title: x.title, w: words(x.title), p: 1 - (i % 10) * 0.05 })).filter(t => t.w.length > 1 || t.w[0]?.length > 2);
  const read = popular.map(t => ({ f: flat(t).slice(0, 16), w: words(t) })), readBy = new Map(); for (const r of read) for (const w of r.w) readBy.has(w) ? readBy.get(w).push(r) : readBy.set(w, [r]);
  const groups = cluster(items.filter(x => now - x.at < 30 * 36e5), groupOf);
  groups.forEach((g, i) => g.items.forEach((x, k) => { x.g = i; x.places = g.news + g.community; x.lead = k === 0; x.recent = new Set(g.items.filter(y => now - y.at < 6 * 36e5).map(y => y.source)).size; }));

  for (const x of all) {
    const cat = groupOf(x.source), age = Math.max(0.3, (now - x.at) / 36e5), h = history[x.url] ?? {};
    const wide = x.places ?? x.p ?? 0, importance = (wide >= 2 ? clip(Math.log2(wide) / 3) : 0) * (cat === 'community' ? 0.4 : 1);   // p는 지난 글이 한창일 때 다룬 곳의 수
    const perHour = cat !== 'community' ? 0 : h.real ? h.rate : (x.count ?? 0) / (age + 1);   // 처음 본 글은 평균으로, 두 번째부터는 실제로 늘어난 수로 잰다
    const low = x.title.toLowerCase(), key = age > 60 ? undefined : trend.filter(t => t.w.filter(w => low.includes(w)).length >= Math.min(2, t.w.length)).sort((a, b) => b.p - a.p)[0];
    const surge = surgeOf({ perHour, places: x.recent ?? 1, keyword: key ? key.p : 0, age });
    const inRead = cat !== 'community' && (read.some(r => r.f.length > 9 && x.f.startsWith(r.f)) || x.w.some(w => readBy.get(w)?.some(r => same(r.w, x.w) >= 0.5)));
    let popularity = inRead ? 0.7 : 0;
    if (cat === 'community') popularity = clip(0.5 * Math.log2(1 + (x.count ?? 0) / (x.mid + 5)) / 3.2 + 0.5 * Math.log10(1 + (x.count ?? 0)) / 3);
    if (['hn', 'svr', 'dcai', 'agihunt'].includes(x.source)) popularity = clip(Math.log10(1 + (x.points ?? 0) + (x.count ?? 0)) / 3.2);
    let bonus = 0, type = '';
    if (cat === 'it') {
      const m = IT_TYPES.find(t => t[0].test(x.title.replace(/hacker news|해커뉴스/gi, ''))); if (m) { bonus += m[1]; type = m[2]; }
      if (x.source === 'geeknews') bonus += 12;
      if (x.source === 'dcai' && (CHATTER.test(x.title) || /ㅋㅋ|ㄷㄷ|ㅅㅂ|시발|씨발|새끼|존나|좆/.test(x.title))) bonus -= 18;
      if (['etnews', 'zdnet', 'digitaltoday'].includes(x.source) && !IT_WORD.test(x.title)) bonus -= 22;
    }
    if (PR.test(x.title)) bonus -= 25;
    if (cat === 'community') {
      const junk = CHATTER.test(x.title) || thin(x.title), image = /\.(jpe?g|png|gif|mp4|webp|jpgif)\s*$/i.test(x.title);
      if (junk) bonus -= 15;
      const need = Math.max(MIN_REPLY, x.mid) * (image ? 2 : 1);
      x.low = junk || !((x.count ?? 0) >= Math.min(150, need) || perHour >= (image ? 60 : 30) || x.places >= 3 || !!key);
    }
    if (/\[[^\]]*(논썰|칼럼|사설|기고|오피니언)[^\]]*\]|^\[?(사설|칼럼)/.test(x.title)) bonus -= 14;
    const base = WEIGHT.importance * importance + WEIGHT.surge * surge + WEIGHT.popular * popularity + WEIGHT.fresh * Math.exp(-age / 8) + bonus;
    x.raw = Math.max(0, base) * (0.45 + 0.55 * Math.exp(-age / (cat === 'it' ? 30 : 16)));
    const proof = [];
    if (x.places >= 2) proof.push(`${x.places}곳이 함께 다뤘어요`);
    if (x.source === 'hn') proof.push(`해커뉴스에서 추천 ${x.points}개, 댓글 ${x.count}개를 받았어요`);
    if (x.source === 'agihunt') proof.push(x.posts > 1 ? `X에서 글 ${x.posts}개가 다룬 소식이에요` : 'X에서 화제인 소식이에요');
    if (key) proof.push(`실시간 검색어 "${key.title}"에 올랐어요`);
    if (inRead) proof.push('언론사에서 많이 본 기사예요');
    if (x.source === 'fmkorea' && x.points) proof.push(`추천 ${x.points.toLocaleString()}개를 받았어요`);
    if (cat === 'community' && x.count >= 20) proof.push(perHour >= 40 ? `댓글 ${x.count.toLocaleString()}개가 한 시간에 ${Math.round(perHour)}개꼴로 달리고 있어요` : `댓글이 ${x.count.toLocaleString()}개 달렸어요`);
    x.why = [type, ...proof].filter(Boolean).slice(0, 2).join('. ');
  }
  // 긱뉴스와 해커뉴스가 같은 일을 다뤘으면 한국어 요점이 있는 긱뉴스를 앞에 세우고 해커뉴스의 반응을 함께 적는다
  for (const x of items) if (x.source === 'geeknews' && x.g != null) {
    const hn = items.find(y => y.g === x.g && y.source === 'hn');
    if (hn) { x.raw = Math.max(x.raw, hn.raw) + 0.1; x.why = [IT_TYPES.find(t => t[0].test(x.title))?.[2], `해커뉴스에서 추천 ${hn.points}개, 댓글 ${hn.count}개를 받았어요`].filter(Boolean).join('. '); }
  }
  // AGI Hunt의 제목은 자동 번역이라, 국내 매체가 같은 일을 다뤘으면(제목의 낱말이 둘 이상 겹치면) 그 기사를 앞에 세운다
  for (const x of items) if (x.source === 'agihunt' && x.g != null) {
    const best = items.filter(y => y.g === x.g && groupOf(y.source) !== 'community' && !['agihunt', 'hn', 'dcai'].includes(y.source) && y.w.filter(w => x.w.includes(w)).length >= 2).sort((a, b) => b.raw - a.raw)[0];
    if (best) best.raw = Math.max(best.raw, x.raw) + 0.1;
  }
  // 묶음의 대표는 점수가 가장 높은 기사와 비슷한 것들(85% 이상) 가운데 이야기를 가장 잘 담은 제목으로 세운다. 늦게 올린 언론사만 앞에 서지 않게 한다.
  // 같은 큰 이야기에서 갈라진 묶음은 두 번째부터 조금씩 낮춰서 위쪽을 다 차지하지 않게 한다.
  const best = groups.map(g => { const l = g.items.filter(x => groupOf(x.source) !== 'community'), high = Math.max(0, ...l.map(x => x.raw)); return { g, l, high }; }).filter(b => b.l.length).sort((a, b) => b.high - a.high), topics = [];
  for (const { g, l, high } of best) {
    const lead = l.filter(x => x.raw >= high * 0.85).sort((a, b) => b.fit - a.fit)[0]; lead.raw = high + 0.1;
    if (l.length < 2) continue;
    const topic = topics.find(t => dot(t.sum, g.sum) >= TOPIC); if (!topic) { topics.push({ sum: g.sum, n: 0 }); continue; }
    const less = SAME_TOPIC ** ++topic.n; for (const x of l) x.raw *= less;
  }
  // 종류마다 점수 규모가 달라서, 그 종류 안에서 몇 번째로 돋보이는지를 함께 본다
  for (const c of ['news', 'community', 'it', 'game']) {
    const mine = items.filter(x => groupOf(x.source) === c).sort((a, b) => b.raw - a.raw), met = new Set();
    let nth = 0;
    for (const x of mine) {
      x.score = Math.round((x.raw * 0.7 + 28 * Math.exp(-nth / 7) * Math.min(1, x.raw / 12)) * 10) / 10;
      if (x.g == null || c === 'community' || !met.has(x.g)) nth++;   // 같은 이슈의 기사 여러 개는 한 번만 센다
      met.add(x.g);
    }
  }
  items.sort((a, b) => b.score - a.score);
  // 묶인 기사는 가장 점수가 높은 하나만 앞에 세운다. 커뮤니티 글은 저마다 다른 이야기라 그대로 둔다.
  const shown = new Set();
  for (const x of items) if (x.g != null && groupOf(x.source) !== 'community') { if (shown.has(x.g)) x.dup = true; else shown.add(x.g); }
  // 여러 커뮤니티에 같은 글이 퍼졌으면 최신순에는 반응이 가장 큰 하나만 둔다
  const posts = items.filter(x => groupOf(x.source) === 'community' && !x.low).sort((a, b) => (b.count ?? 0) - (a.count ?? 0)), kept = told();
  for (const x of posts) if (kept.has(x, 0.6)) x.low = true; else kept.add(x);
  // 지난 글: 반응이 컸던 것과 덜 오래된 것을 앞에 두고, 이미 나온 이야기와 겹치면 접는다
  older.forEach(x => { x.score = Math.round(x.raw * Math.exp(-(now - x.at) / 864e5 / 5) * 10) / 10; });
  older.sort((a, b) => b.score - a.score || b.at - a.at);
  const met = Object.fromEntries(['news', 'community', 'it', 'game'].map(c => [c, told()]));
  for (const x of items) met[groupOf(x.source)].add(x);
  for (const x of older) { const c = groupOf(x.source); if (met[c].has(x, 0.5)) { x.dup = true; if (c === 'community') x.low = true; } else met[c].add(x); }
  const slim = x => ({ title: x.title, ko: x.ko, url: x.url, source: x.source, time: x.time, count: x.count, points: x.points });
  return {
    feed: twins([...items, ...older].map(x => ({ ...slim(x), score: x.score, g: x.g, places: x.places, why: x.why, dup: x.dup, low: x.low || undefined }))),
    groups: groups.map(g => ({ title: g.items[0].title, news: g.news, community: g.community, items: g.items.slice(0, 8).map(slim) })),
    issues: leading(groups, now),
  };
}
