// node --test tests/v05_first_use.mjs   What a person meets on a first run, offline: the command that installs the kit,
// Windows command-line tools (.cmd), the service on a real host, and the ways into someone else's account.
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `caidev v05 ${n} 한글 `));
const {startServer} = await import('../templates/service/server.mjs');
const {newService} = await import('../lib/scaffold.mjs');
const {planDeploy} = await import('../lib/deploy.mjs');
const {KV, FILE_LIBS} = await import('../templates/service/lib/adapters.mjs');

test('every command we print or write down fetches our GitHub repository, also with npm 12 (never an npm name nobody owns)', () => {
  const files = ['README.md', 'README.ko.md', 'docs/index.html', 'skill/SKILL.md', ...fs.readdirSync(path.join(KIT, 'skill', 'references')).map((f) => 'skill/references/' + f)];
  const shown = files.map((f) => [f, fs.readFileSync(path.join(KIT, f), 'utf8')]);
  for (const args of [['help'], ['doctor'], ['providers']]) shown.push([args[0], spawnSync(process.execPath, [path.join(KIT, 'bin', 'cli.mjs'), ...args], {encoding: 'utf8', env: {...process.env, NO_COLOR: '1', CONNECT_AI_CMD: ''}}).stdout]);
  for (const [f, t] of shown) {
    assert.ok(!/npx (-y |--yes )?connect-ai-developer/.test(t), f + ' runs an npm name that is not ours');
    assert.ok(!/npx github:/.test(t), f + ': npm 12 refuses npx github: without --allow-git=root');
  }
});

test('Windows: npm, vercel and gcloud are .cmd files, so they go through cmd.exe with every value quoted', async () => {
  const {winCommand} = await import('../lib/win.mjs');
  const bin = path.join(tmp('win'), 'Program Files'); fs.mkdirSync(bin, {recursive: true});
  for (const f of ['npm.cmd', 'gcloud.cmd', 'gh.exe']) fs.writeFileSync(path.join(bin, f), '');
  const o = {platform: 'win32', env: {PATH: bin}};
  assert.equal(winCommand('npm', ['ci', '--ignore-scripts'], o), `"${path.join(bin, 'npm.cmd')}" ci --ignore-scripts`);
  assert.equal(winCommand('gcloud', ['--update-env-vars', 'APP_NAME=R&D 가게', 'C:\\my dir\\'], o), `"${path.join(bin, 'gcloud.cmd')}" --update-env-vars "APP_NAME=R&D 가게" "C:\\my dir\\\\"`);
  assert.throws(() => winCommand('gcloud', ['a" & calc & "'], o), /cannot/);
  assert.throws(() => winCommand('gcloud', ['%PATH%'], o), /cannot/);
  assert.equal(winCommand('gh', ['a b'], o), null); // a real program: no shell
  assert.equal(winCommand('nothere', [], o), null);
  assert.equal(winCommand('npm', ['ci'], {platform: 'linux', env: {PATH: bin}}), null);
});

// a browser that keeps cookies
const running = [];
after(() => Promise.all(running.map((s) => s.close())));
async function service(env = {}, opts = {}) {
  const dir = tmp('svc');
  const s = await startServer({dir: path.join(KIT, 'templates', 'service'), dataDir: dir, env: {PAYMENTS: 'mock', MOCK_WEBHOOK_SECRET: 'x', ...env}, port: 0, log: () => {}, ...opts});
  running.push(s);
  const port = s.server.address().port;
  const person = () => {
    const jar = {};
    const go = (method, p, {body, type = 'application/x-www-form-urlencoded', cookie = '', headers = {}} = {}) => new Promise((ok, bad) => {
      const r = http.request({host: '127.0.0.1', port, method, path: p, headers: {cookie: [...Object.entries(jar).map(([k, v]) => `${k}=${v}`), cookie].filter(Boolean).join('; '), ...(body ? {'content-type': type, 'content-length': Buffer.byteLength(body)} : {}), ...headers}}, (res) => {
        const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => { for (const x of res.headers['set-cookie'] || []) { const m = /^([^=]+)=([^;]*)/.exec(x); jar[m[1]] = m[2]; } ok({status: res.statusCode, loc: decodeURIComponent(res.headers.location || ''), text: Buffer.concat(c).toString()}); });
      });
      r.on('error', bad); r.end(body);
    });
    const form = async (p, f, headers) => { const pre = /name="pre" value="(\w+)"/.exec((await go('GET', p)).text)[1]; return go('POST', p, {body: new URLSearchParams({pre, ...f}).toString(), headers}); };
    const csrf = async () => /name="csrf" value="(\w+)"/.exec((await go('GET', '/dashboard')).text)[1];
    return {go, form, csrf};
  };
  return {...s, person};
}
const PW = {password: 'long-enough-1'};
const upload = (csrf, name, bytes) => ({type: 'multipart/form-data; boundary=x', body: Buffer.concat([Buffer.from(`--x\r\nContent-Disposition: form-data; name="csrf"\r\n\r\n${csrf}\r\n--x\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\n\r\n`), bytes, Buffer.from('\r\n--x--\r\n')])});

test('a cookie another app on this computer left behind does not break the service', async () => {
  const s = await service();
  assert.equal((await s.person().go('GET', '/', {cookie: 'other=100%'})).status, 200);
});

test('a photo over the limit gets the "too big" page, not a dropped connection; a long emoji name still downloads', async () => {
  const s = await service(); const a = s.person();
  await a.form('/signup', {email: 'a@example.com', ...PW}); const csrf = await a.csrf();
  const big = await a.go('POST', '/files', upload(csrf, 'big.txt', Buffer.alloc(9 * 1024 * 1024, 97)));
  assert.equal(big.status, 413); assert.match(big.text, /너무 커요/);
  await a.go('POST', '/files', upload(csrf, 'a' + '😀'.repeat(80) + '.txt', Buffer.from('hi')));
  const id = /\/files\/(f_[\w-]+)/.exec((await a.go('GET', '/dashboard')).text)[1];
  assert.equal((await a.go('GET', '/files/' + id)).status, 200);
});

test('five wrong passwords stop that account for a minute, not everyone behind the same proxy', async () => {
  const s = await service(); const good = s.person(), bad = s.person();
  await good.form('/signup', {email: 'good@example.com', ...PW});
  await good.form('/signup', {email: 'other@example.com', ...PW});
  await good.form('/signup', {email: 'third@example.com', ...PW});
  const many = await Promise.all(Array.from({length: 9}, () => s.person().form('/login', {email: 'other@example.com', password: 'wrong'})));
  assert.ok(many.filter((r) => /잠시 뒤에/.test(r.loc)).length >= 3, 'tries at the same moment are counted too');
  for (let i = 0; i < 5; i++) await bad.form('/login', {email: 'good@example.com', password: 'wrong'});
  assert.match((await bad.form('/login', {email: 'GOOD@example.com ', ...PW})).loc, /잠시 뒤에/);
  assert.equal((await s.person().form('/login', {email: 'third@example.com', ...PW})).loc, '/dashboard');
});

test('deployed: nobody can sign up as the admin address, and the pay button stays on the site', async () => {
  const live = {K_SERVICE: 'shop', HOST: '127.0.0.1', ADMIN_EMAILS: 'boss@example.com'};
  const s = await service(live); const x = s.person();
  assert.match((await x.form('/signup', {email: 'Boss@Example.com', ...PW})).loc, /^\/signup\?e=/);
  assert.equal((await s.store.find('users', 'email', 'boss@example.com')).length, 0);
  await x.form('/signup', {email: 'buyer@example.com', ...PW}); const csrf = await x.csrf();
  const r = await x.go('POST', '/checkout', {body: new URLSearchParams({csrf, plan: 'pro', provider: 'mock'}).toString()});
  assert.match(r.loc, /^\/mock-pay\/ord_/); // was http://127.0.0.1:8080/..., the buyer's own computer
  const local = await service({ADMIN_EMAILS: 'boss@example.com'}); // on your own computer it still works
  assert.equal((await local.person().form('/signup', {email: 'boss@example.com', ...PW})).loc, '/dashboard');
});

test('a server other people can reach is guarded like Cloud Run: the admin address cannot be taken by signing up', async () => {
  const admin = {ADMIN_EMAILS: 'boss@example.com'};
  // our Dockerfile on any other host, before PUBLIC_URL is set (or with a plain http one)
  for (const env of [{HOST: '0.0.0.0', NODE_ENV: 'production'}, {HOST: '0.0.0.0', NODE_ENV: 'production', PUBLIC_URL: 'http://shop.example.com'}, {HOST: '0.0.0.0'}, {NODE_ENV: 'production'}, {PUBLIC_URL: 'http://shop.example.com'}]) {
    const s = await service({...admin, ...env}); const x = s.person();
    assert.match((await x.form('/signup', {email: 'boss@example.com', ...PW})).loc, /^\/signup\?e=/, JSON.stringify(env));
    assert.equal((await x.go('GET', '/admin')).status, 404);
  }
  const mine = await service({...admin, PUBLIC_URL: 'http://localhost:3000'});
  assert.equal((await mine.person().form('/signup', {email: 'boss@example.com', ...PW})).loc, '/dashboard');
  const s = await service(admin); // this computer only, but opened to the internet through a tunnel or nginx
  assert.match((await s.person().form('/signup', {email: 'boss@example.com', ...PW}, {'x-forwarded-for': '203.0.113.9'})).loc, /^\/signup\?e=/);
});

test('one address trying passwords across many accounts is stopped, and on Cloud Run nobody else is', async () => {
  const s = await service({K_SERVICE: 'shop', HOST: '127.0.0.1'});
  await s.person().form('/signup', {email: 'good@example.com', ...PW});
  const from = (ip) => ({'x-forwarded-for': '10.9.9.9, ' + ip}); // Google adds the real address last; what is before it can be made up
  const tryOne = async (i) => /잠시 뒤에/.test((await s.person().form('/login', {email: `u${i}@example.com`, password: 'password123'}, from('203.0.113.9'))).loc);
  const stopped = []; for (let i = 0; i < 60; i++) stopped.push(await tryOne(i));
  assert.deepEqual([stopped.indexOf(true), stopped.filter(Boolean).length], [50, 10]);
  assert.match((await s.person().form('/login', {email: 'good@example.com', ...PW}, from('203.0.113.9'))).loc, /잠시 뒤에/);
  assert.equal((await s.person().form('/login', {email: 'good@example.com', ...PW}, from('198.51.100.7'))).loc, '/dashboard');
});

test('the limit per address counts wrong passwords only, and opens again after a minute', async () => {
  const {makeAuth} = await import('../templates/service/lib/auth.mjs');
  const users = [], now = Date.now; let t = now();
  const auth = makeAuth({find: async (_, k, v) => users.filter((u) => u[k] === v), put: async (n, id, o) => { if (n === 'users') users.push(o); }});
  await auth.signUp('a@example.com', PW.password);
  Date.now = () => t;
  try {
    for (let i = 0; i < 49; i++) await assert.rejects(auth.logIn(`u${i}@example.com`, 'x', '1.1.1.1'), /맞지 않아요/);
    for (let i = 0; i < 3; i++) await auth.logIn('a@example.com', PW.password, '1.1.1.1');
    await assert.rejects(auth.logIn('b@example.com', 'x', '1.1.1.1'), /맞지 않아요/);
    await assert.rejects(auth.logIn('a@example.com', PW.password, '1.1.1.1'), /잠시 뒤에/);
    t += 61000;
    await auth.logIn('a@example.com', PW.password, '1.1.1.1');
  } finally { Date.now = now; }
});

// the deploy plan of a service with these .env lines: the values and the secret names Cloud Run would get
const cloudrun = (extra) => {
  const d = path.join(tmp('run'), 'shop'); newService(d, {payments: ['mock']});
  const f = path.join(d, '.env');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').split('\n').filter((l) => !Object.keys(extra).includes(l.split('=')[0])).join('\n') + '\n' + Object.entries(extra).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
  const p = planDeploy(d, 'cloudrun', {prod: true}), c = p.commands[0], arg = (n) => (c.includes(n) ? c[c.indexOf(n) + 1] : '');
  const v = arg('--update-env-vars');
  return {lines: p.lines, vars: Object.fromEntries((v.startsWith('^@@^') ? v.slice(4).split('@@') : v.split(',')).map((x) => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)])), secrets: arg('--update-secrets').split(',').map((x) => x.split('=')[0])};
};

test('deploy cloudrun never sends an address of this computer, and says so', () => {
  for (const u of ['http://localhost:3000', 'http://127.0.0.1:3000', 'https://localhost:3000', 'http://shop.example.com', '']) {
    const p = cloudrun({PUBLIC_URL: u});
    assert.ok(!('PUBLIC_URL' in p.vars), u); assert.ok(p.lines.some((l) => /PUBLIC_URL/.test(l) && /https/.test(l)), u);
  }
  const ok = cloudrun({PUBLIC_URL: 'https://shop.example.com'});
  assert.equal(ok.vars.PUBLIC_URL, 'https://shop.example.com'); assert.ok(!ok.lines.some((l) => /PUBLIC_URL/.test(l)));
  const sb = cloudrun({DB: 'supabase', SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_SERVICE_ROLE_KEY: 'x'}); // what setup writes for local Supabase
  assert.ok(!('SUPABASE_URL' in sb.vars)); assert.ok(sb.lines.some((l) => /not sent/.test(l) && /SUPABASE_URL/.test(l)));
});

test('deploy cloudrun: with every store you can pick, the service gets all it needs to start', () => {
  const picks = [...Object.entries(KV).map(([k, x]) => [{DB: 'kv', KV_DRIVER: k}, x.need]), ...Object.entries(FILE_LIBS).map(([k, x]) => [{FILES: k}, x.need])];
  for (const [pick, need] of picks) {
    const p = cloudrun({...pick, ...Object.fromEntries(need.map((k) => [k, 'https://x.example.com/v']))});
    for (const k of need) assert.ok(k in p.vars !== p.secrets.includes(k), `${JSON.stringify(pick)} ${k}`);
  }
  assert.ok(!('HEADLINE' in cloudrun({}).vars)); // still the starter's sample sentence
  const redis = cloudrun({DB: 'kv', KV_DRIVER: 'redis', REDIS_URL: 'redis://u:hunter2@h.example.com'});
  assert.ok(redis.secrets.includes('REDIS_URL') && !JSON.stringify(redis).includes('hunter2')); // it carries the password
  const all = {SUPABASE_BUCKET: 'b', AZURE_BLOB_CONTAINER: 'c', AZURE_TABLE: 't', COSMOS_DATABASE: 'd', MONGODB_DB: 'm', S3_PATH_STYLE: '0', PAYPAL_WEBHOOK_ID: 'WH', HEADLINE: '우리 가게, 첫 문장', SUBLINE: 'y', APP_NAME: 'A=B 가게'};
  const p = cloudrun({...all, MY_OWN_SETTING: 'hunter3'});
  assert.deepEqual(Object.fromEntries(Object.keys(all).map((k) => [k, p.vars[k]])), all);
  assert.ok(p.lines.some((l) => /not sent/.test(l) && /MY_OWN_SETTING/.test(l))); assert.ok(!JSON.stringify(p).includes('hunter3'));
});

test('deploy cloudrun sends every setting the service refuses to start without', () => {
  const d = path.join(tmp('run'), 'shop'); newService(d, {payments: ['mock', 'polar', 'portone']});
  const f = path.join(d, '.env');
  fs.appendFileSync(f, '\nPOLAR_PRODUCT_ID=prod_1\nPOLAR_PRODUCT_ID_PRO=prod_2\nPORTONE_STORE_ID=store-1\nPORTONE_TEST=1\nLEMONSQUEEZY_VARIANT_ID_PRO=9\nLOGINS=google\nPUBLIC_URL=https://shop.example.com\nADMIN_EMAILS=boss@example.com\n');
  const p = planDeploy(d, 'cloudrun', {prod: true});
  const c = p.commands[0], vars = c[c.indexOf('--update-env-vars') + 1];
  assert.ok(vars.startsWith('^@@^') && vars.includes('@@PAYMENTS=mock,polar,portone@@'), vars); // a comma inside a value
  const sent = vars.slice(4).split('@@').map((x) => x.split('=')[0]);
  for (const k of ['POLAR_PRODUCT_ID', 'POLAR_PRODUCT_ID_PRO', 'PORTONE_STORE_ID', 'PORTONE_TEST', 'PUBLIC_URL', 'LEMONSQUEEZY_VARIANT_ID_PRO', 'LOGINS']) assert.ok(sent.includes(k), k);
  assert.ok(!sent.some((k) => /SECRET|TOKEN|ADMIN/.test(k)));
  assert.ok(p.lines.some((l) => /ADMIN_EMAILS/.test(l)));
});
