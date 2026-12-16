/* Connection failures, made for real on this computer, each named for what it
   is (src/main/neterr.js): a secure server signed by an authority this
   computer doesn't trust (what a Wi-Fi sign-in page or a filtering firewall
   looks like), a server that never answers, one that hangs up, a closed
   port, an address that doesn't exist. Run: npm run test:neterr
   (openssl makes the certificates; without it those two cases are skipped). */
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import Anthropic from '@anthropic-ai/sdk';
import { netKind, netMessage, isNetError, hostName, isLocal } from '../src/main/neterr.js';

let fails = 0;
const eq = (what, got, want) => {
  if (got === want) return;
  fails++; console.log('✗ ' + what + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want));
};
const has = (what, text, bit) => { if (!String(text).includes(bit)) { fails++; console.log('✗ ' + what + ': "' + text + '" lacks "' + bit + '"'); } };
const listen = (srv) => new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(srv.address().port)));
const failOf = (p) => p.then(() => null, (e) => e);
const codeOf = (e) => { for (let x = e; x; x = x.cause) if (typeof x.code === 'string') return x.code; return ''; };
const show = process.argv.includes('--show');

/* 1. Refused: a port nothing listens on. */
const gone = http.createServer();
const goneport = await listen(gone);
await new Promise((ok) => gone.close(ok));
const refused = await failOf(fetch('http://127.0.0.1:' + goneport + '/'));
eq('closed port', netKind(refused), 'refused');
has('closed port, Ollama', netMessage(refused, 'localhost:' + goneport, { typed: true, local: true }), 'Is Ollama or LM Studio running?');
if (show) console.log('refused (local):', netMessage(refused, 'localhost:11434', { typed: true, local: true }));

/* 2. Timeout: a server that takes the request and never answers. */
const sockets = new Set();
const hang = http.createServer(() => { /* never answers */ });
hang.on('connection', (s) => sockets.add(s));
const hangport = await listen(hang);
const timedOut = await failOf(fetch('http://127.0.0.1:' + hangport + '/', { signal: AbortSignal.timeout(300) }));
eq('no answer', netKind(timedOut), 'timeout');
has('no answer', netMessage(timedOut, 'Cocoon Cloud'), 'Cocoon Cloud took too long');
if (show) console.log('timeout:', netMessage(timedOut, 'Cocoon Cloud'));

/* 3. Dropped: a server that hangs up as soon as someone connects. */
const rude = http.createServer();
rude.on('connection', (s) => s.destroy());
const rudeport = await listen(rude);
const dropped = await failOf(fetch('http://127.0.0.1:' + rudeport + '/'));
eq('hung up (' + codeOf(dropped) + ')', netKind(dropped), 'dropped');
if (show) console.log('dropped:', netMessage(dropped, 'Cocoon Cloud'));

/* 4. Not found: .invalid never resolves, online or not. */
const missing = await failOf(fetch('https://cocoon-notes-test.invalid/', { signal: AbortSignal.timeout(8000) }));
eq('no such address (' + codeOf(missing) + ')', netKind(missing), 'notfound');
has('no such address, typed', netMessage(missing, 'cocoon-notes-test.invalid', { typed: true }), 'Check the address');
if (show) console.log('not found:', netMessage(missing, 'Gemini'));

/* 5. Untrusted certificates, made with openssl. */
let hasSsl = true;
try { execFileSync('openssl', ['version'], { stdio: 'ignore' }); } catch { hasSsl = false; }
const servers = [gone, hang, rude];
if (hasSsl) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'neterr-'));
  const f = (n) => path.join(dir, n);
  const ssl = (...a) => execFileSync('openssl', a, { stdio: 'ignore' });
  /* A private authority, like the one a filtering network signs with. */
  ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', f('ca.key'), '-out', f('ca.pem'), '-days', '2', '-subj', '/CN=Some Network Filter CA');
  ssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', f('leaf.key'), '-out', f('leaf.csr'), '-subj', '/CN=localhost');
  fs.writeFileSync(f('ext.cnf'), 'subjectAltName=DNS:localhost,IP:127.0.0.1\n');
  ssl('x509', '-req', '-in', f('leaf.csr'), '-CA', f('ca.pem'), '-CAkey', f('ca.key'), '-CAcreateserial', '-out', f('leaf.pem'), '-days', '2', '-extfile', f('ext.cnf'));
  const read = (n) => fs.readFileSync(f(n));
  const chained = https.createServer({ key: read('leaf.key'), cert: Buffer.concat([read('leaf.pem'), read('ca.pem')]) }, (q, r) => r.end('ok'));
  const chport = await listen(chained);
  const inChain = await failOf(fetch('https://127.0.0.1:' + chport + '/'));
  eq('private authority (' + codeOf(inChain) + ')', netKind(inChain), 'blocked');
  eq('private authority code', codeOf(inChain), 'SELF_SIGNED_CERT_IN_CHAIN');
  has('private authority', netMessage(inChain, 'Cocoon Cloud'), 'Your network is getting in the way of the secure connection to Cocoon Cloud');
  has('private authority', netMessage(inChain, 'Cocoon Cloud'), 'Wi-Fi');
  has('private authority, typed', netMessage(inChain, 'models.example.com', { typed: true }), 'proper certificate');
  if (show) console.log('blocked:', netMessage(inChain, 'Cocoon Cloud'));

  const alone = https.createServer({ key: read('ca.key'), cert: read('ca.pem') }, (q, r) => r.end('ok'));
  const alport = await listen(alone);
  const selfSigned = await failOf(fetch('https://127.0.0.1:' + alport + '/'));
  eq('self-signed (' + codeOf(selfSigned) + ')', netKind(selfSigned), 'blocked');

  /* The Claude library wraps the same failure in its own error. */
  const viaClaude = await failOf(new Anthropic({ apiKey: 'test', baseURL: 'https://127.0.0.1:' + chport, maxRetries: 0 })
    .messages.create({ model: 'claude-haiku-5-5', max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }));
  eq('Claude library, private authority', viaClaude instanceof Anthropic.APIConnectionError, true);
  eq('Claude library, private authority', netKind(viaClaude), 'blocked');
  servers.push(chained, alone);
  fs.rmSync(dir, { recursive: true, force: true });
} else console.log('(openssl not found: certificate cases skipped)');

/* 6. The Claude library: refused and timed out. */
const claudeTo = (port, timeout) => failOf(new Anthropic({ apiKey: 'test', baseURL: 'http://127.0.0.1:' + port, maxRetries: 0, timeout })
  .messages.create({ model: 'claude-haiku-5-5', max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }));
const cRefused = await claudeTo(goneport, 5000);
eq('Claude library, refused', cRefused instanceof Anthropic.APIConnectionError, true);
eq('Claude library, refused', netKind(cRefused), 'refused');
const cSlow = await claudeTo(hangport, 300);
eq('Claude library, timeout', cSlow instanceof Anthropic.APIConnectionTimeoutError, true);
eq('Claude library, timeout', netKind(cSlow), 'timeout');
/* …and its real answers are not connection failures. */
eq('Claude library, a 401', netKind(new Anthropic.AuthenticationError(401, {}, 'bad key', new Headers())), '');

/* 7. The rest, by their codes. */
eq('expired certificate', netKind(new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'CERT_HAS_EXPIRED' }) })), 'clock');
has('expired certificate', netMessage({ cause: { code: 'CERT_HAS_EXPIRED' } }, 'Gemini'), 'date and time');
eq('no network', netKind({ cause: { code: 'EHOSTUNREACH' } }), 'nonetwork');
eq('each address refused', netKind(new TypeError('fetch failed', { cause: new AggregateError([Object.assign(new Error('a'), { code: 'ECONNREFUSED' })]) })), 'refused');
eq('fetch failed, no reason', netKind(new TypeError('fetch failed')), 'unknown');
has('fetch failed, no reason', netMessage(new TypeError('fetch failed'), 'Cocoon Cloud'), 'Could not reach Cocoon Cloud. Check your internet connection.');

/* 8. Not connection failures at all. */
eq('plain error', isNetError(new Error('bad answer')), false);
eq('an app error code', isNetError(Object.assign(new Error('no'), { code: 'bad_key' })), false);
eq('bad JSON', isNetError(new SyntaxError('Unexpected token')), false);
eq('nothing', isNetError(null), false);

/* 9. Names. */
eq('host of a typed address', hostName('https://api.example.com/v1'), 'api.example.com');
eq('host with port', hostName('http://localhost:11434/v1'), 'localhost:11434');
eq('Ollama is local', isLocal('http://localhost:11434/v1'), true);
eq('LM Studio is local', isLocal('http://127.0.0.1:1234/v1'), true);
eq('a service is not', isLocal('https://api.example.com/v1'), false);
eq('a capital first', netMessage(timedOut, 'your calendar').slice(0, 13), 'Your calendar');

for (const s of sockets) s.destroy();
for (const s of servers) s.close();
if (fails) { console.log(fails + ' failed'); process.exit(1); }
console.log('all passed');
