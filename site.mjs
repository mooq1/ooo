// 화면과 글을 GitHub에 올리고, 다른 곳에서 올린 글을 이어받는다. PC와 GitHub 서버가 같은 파일을 쓴다.
// 저장소는 누구나 볼 수 있으므로 글은 열쇠로 잠가서 올린다. 열쇠가 없으면 내용을 볼 수 없다.
// 저장소에는 커밋이 둘만 있다. 앞의 것은 프로그램과 화면, 뒤의 것은 잠근 글이다. 지난 글이 쌓이지 않게 글 커밋은 늘 새것으로 바꿔 끼운다.
// GitHub 서버가 하루 네 번 모아 두는 글은 pool 가지에 따로 둔다. 화면이 있는 main은 업데이트를 누를 때만 바뀐다.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, pbkdf2, randomBytes, randomInt } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

export const CLOUD = process.env.OOO_CLOUD === '1';   // GitHub 서버에서 도는 중인지
export const GATHER = process.env.OOO_GATHER === '1';   // GitHub 서버가 뒤에서 글만 모으는 중인지
const SALT = 'mooq1/ooo', HOME = 'https://mooq1.github.io/ooo/';   // SALT는 index.html의 stretch와 같게 둔다
const PROGRAM = ['server.mjs', 'site.mjs', 'rank.mjs', 'summary.mjs', 'CREDITS.txt'], FLOWS = ['gather.yml', 'update.yml'];
const here = path.dirname(fileURLToPath(import.meta.url)), at = name => path.join(here, name);
const WHO = CLOUD ? Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap(x => [[`GIT_${x}_NAME`, 'github-actions[bot]'], [`GIT_${x}_EMAIL`, '41898282+github-actions[bot]@users.noreply.github.com']])) : {};

function git(args, input, raw = false) {
  return new Promise((ok, no) => {
    const p = spawn('git', args, { cwd: here, windowsHide: true, timeout: 90000, env: { ...process.env, ...WHO, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } });
    const out = []; let err = ''; p.stdout.on('data', x => out.push(x)); p.stderr.on('data', x => err += x);
    p.on('error', no); p.on('close', code => { const b = Buffer.concat(out); code === 0 ? ok(raw ? b : b.toString().trim()) : no(new Error((err.split('\n').find(l => /rejected|error|fatal|refus/i.test(l)) ?? err.split('\n')[0]).trim().slice(0, 200) || 'git ' + code)); });
    p.stdin.on('error', () => {}); p.stdin.end(input);
  });
}

// ===== 잠그고 풀기 =====
// 열쇠는 이 PC의 주소.txt와 GitHub 저장소의 비밀 칸(OOO_KEY)에만 둔다. 올리지 않는다.
function word() {
  if (CLOUD) { const key = (process.env.OOO_KEY ?? '').trim().toLowerCase(); if (!/^[a-z2-9]{8}$/.test(key)) throw new Error('저장소의 비밀 칸 OOO_KEY에 여덟 글자 열쇠가 없음'); return key; }
  if (!fs.existsSync(at('주소.txt'))) {
    const letters = 'abcdefghijkmnpqrstuvwxyz23456789', key = Array.from({ length: 8 }, () => letters[randomInt(letters.length)]).join('');   // 헷갈리는 l, o, 0, 1은 뺀다
    fs.writeFileSync(at('주소.txt'), `휴대폰에서 이 주소를 그대로 열면 됩니다. 한 번 열면 그 기기는 열쇠를 기억합니다.\r\n\r\n${HOME}#${key}\r\n\r\n# 뒤의 여덟 글자가 열쇠입니다. 주소를 아는 사람은 누구나 볼 수 있으니 다른 사람에게 보내지 마세요.\r\n`);
  }
  const key = /#([a-z2-9]{8})(?![\w-])/.exec(fs.readFileSync(at('주소.txt'), 'utf8'))?.[1];
  if (!key) throw new Error('주소.txt에 열쇠가 없음');
  return key;
}
let mixed;   // 짧은 열쇠를 하나씩 맞춰 보기 어렵게 60만 번 섞는다
const strong = async () => mixed ??= await promisify(pbkdf2)(word(), SALT, 600000, 32, 'sha256');
async function lock(data) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', await strong(), iv);   // 앞 12바이트는 일회용 번호, 끝 16바이트는 위조 확인 값
  return Buffer.concat([iv, c.update(gzipSync(JSON.stringify(data), { level: 9 })), c.final(), c.getAuthTag()]);
}
async function open(b) {
  const c = createDecipheriv('aes-256-gcm', await strong(), b.subarray(0, 12)); c.setAuthTag(b.subarray(-16));
  return JSON.parse(gunzipSync(Buffer.concat([c.update(b.subarray(12, -16)), c.final()])));
}

// 올리는 화면은 PC 화면과 같은 파일이다. 잠긴 글을 푸는 방식만 켜고, 사진은 언론사에서 바로 받고, 업데이트는 GitHub에 부탁하게 한다.
export function webPage() {
  let page = fs.readFileSync(at('index.html'), 'utf8');
  for (const [a, b] of [['const LOCKED = false;', 'const LOCKED = true;'], ["img-src 'self' data:", 'img-src https: data:'], ["connect-src 'self'", "connect-src 'self' https://api.github.com"]]) {
    if (!page.includes(a)) throw new Error('화면 파일에서 바꿀 자리를 찾지 못함');
    page = page.replace(a, b);
  }
  return page;
}
export const ready = () => fs.existsSync(at('.git'));   // 올리는 곳을 정하지 않은 폴더면 건너뛴다

// ===== 이어받기 =====
// 올라가 있는 글(state)이 여기 것보다 새것이면, 뒤에서 모아 둔 글(pool)은 지난번에 본 것과 다르면 돌려준다.
// head는 마지막으로 확인한 저장소의 상태이고, 그 뒤에 남이 올렸으면 덮어쓰지 않는 데 쓴다.
let head = '', checked = '', pooled = '';
const boxOf = async (tip, name) => (await git(['ls-tree', '--name-only', tip])).split('\n').includes(name) ? open(await git(['show', `${tip}:${name}`], undefined, true)) : null;
const bring = async branch => { await git(['fetch', '-q', '--depth=1', 'origin', branch]); return git(['rev-parse', 'FETCH_HEAD']); };
export async function pull(updated) {
  const far = Object.fromEntries((await git(['ls-remote', 'origin', 'refs/heads/main', 'refs/heads/pool'])).split('\n').filter(Boolean).map(l => l.split(/\s+/).reverse()));
  let state = null, pool = null;
  head = CLOUD ? await git(['rev-parse', 'HEAD']) : far['refs/heads/main'] ?? '';
  if (head && head !== checked) {
    if (!CLOUD) head = await bring('main');
    const got = await boxOf(head, 'state.enc'); checked = head;
    if (got && got.data.updated > updated) state = got;
  }
  const tip = far['refs/heads/pool'];
  if (tip && tip !== pooled) {
    const got = await bring('pool').catch(e => { if (GATHER) throw e; console.error('모아 둔 글을 이어받지 못함:', e.message); });   // 모으는 중이면 멈춘다. 그대로 가면 앞서 모아 둔 글을 덮어쓴다
    if (got) { pool = await boxOf(got, 'pool.enc').catch(() => null); pooled = tip; }   // 열쇠를 바꾸기 전에 잠근 글은 버린다
  }
  return { state, pool };
}

// ===== 올리기 =====
const add = async (name, body) => `100644 blob ${await git(['hash-object', '-w', '--stdin'], body)}\t${name}\n`;
const tree = lines => git(['mktree'], lines), commit = (t, parent, say = 'update') => git(['commit-tree', t, ...(parent ? ['-p', parent] : []), '-m', say]);
// boxes.data는 휴대폰 화면이 쓰는 글, boxes.first는 그 가운데 먼저 보일 앞부분, boxes.state는 다른 곳에서 이어받을 때 쓰는 전체 자료다
export async function publish(boxes) {
  let files, base, mark, done;
  if (CLOUD) {
    files = (await git(['ls-tree', 'HEAD'])).split('\n').filter(l => !/\t\w+\.enc$/.test(l)).join('\n') + '\n';
    base = await git(['rev-parse', '-q', '--verify', 'HEAD~1']).catch(() => head);
  } else {
    const page = webPage(), [flows, program] = [FLOWS, PROGRAM].map(l => l.map(n => [n, fs.readFileSync(at(n))]));
    const h = createHash('sha256').update(word()).update(JSON.stringify(boxes.data)).update(page); for (const [, b] of [...flows, ...program]) h.update(b);
    mark = h.digest('hex'); done = at('.git/uploaded');
    if (fs.existsSync(done) && fs.readFileSync(done, 'utf8') === mark) return false;
    let jobs = ''; for (const [n, b] of flows) jobs += await add(n, b);
    files = `040000 tree ${await tree(`040000 tree ${await tree(jobs)}\tworkflows\n`)}\t.github\n` + await add('.nojekyll', '') + await add('index.html', page);
    for (const [n, b] of program) files += await add(n, b);
    base = await commit(await tree(files));
  }
  for (const [name, box] of Object.entries(boxes)) files += await add(name + '.enc', await lock(box));
  const next = await commit(await tree(files), base);
  await git(['push', '-q', `--force-with-lease=refs/heads/main:${head}`, 'origin', next + ':refs/heads/main']);
  head = checked = next;
  if (!CLOUD) { fs.writeFileSync(done, mark); await git(['reflog', 'expire', '--expire=now', '--all']).then(() => git(['prune', '--expire=now'])).catch(() => {}); }   // 이 PC에 쌓인 지난 사본을 지운다. 이력(reflog)에 걸린 사본은 지워지지 않아서 이력부터 비운다
  return true;
}
export const pushPool = async box => git(['push', '-q', '--force', 'origin', await commit(await tree(await add('pool.enc', await lock(box)))) + ':refs/heads/pool']);

// ===== 지난 버전 =====
// 프로그램 파일이 바뀌었으면 켤 때마다 이 PC의 versions 가지에 저절로 남긴다. 올리지 않는다. 되돌리는 방법은 기준.md에 적어 두었다.
export async function keepVersion() {
  if (!ready()) return;
  const now = fs.readdirSync(here).filter(n => /\.(mjs|html|yml|md|bat|ico)$/.test(n) || n === 'CREDITS.txt').map(n => [n, fs.readFileSync(at(n))]);
  const old = (await git(['ls-tree', '-z', 'refs/heads/versions']).catch(() => '')).split('\0').filter(Boolean).map(l => l.split(/ blob |\t/).slice(1).join(' ')).sort().join('\n');
  if (now.map(([n, b]) => createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex') + ' ' + n).sort().join('\n') === old) return;
  let files = ''; for (const [n, b] of now) files += await add(n, b);
  const when = new Date().toLocaleString('sv-SE').slice(0, 16), last = await git(['rev-parse', '-q', '--verify', 'refs/heads/versions']).catch(() => '');
  await git(['update-ref', 'refs/heads/versions', await commit(await tree(files), last, when)]);
}
