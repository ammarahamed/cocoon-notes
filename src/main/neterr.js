/* Why a request got no answer, in words a person can act on.

   fetch only says "fetch failed"; the reason sits in its cause, as the code
   the system gave (SELF_SIGNED_CERT_IN_CHAIN, ENOTFOUND…). The one that
   matters most: a Wi-Fi sign-in page, or a firewall or filter that inspects
   secure traffic, shows up as a certificate the app can't trust. That is the
   network getting in the way, not the service being down, and "check your
   internet connection" sends people looking in the wrong place.

   Callers keep the error code 'offline' for all of these: Settings throws
   away a typed Cocoon Cloud code on any other error, and a network problem
   says nothing about the code. No imports, so the tests can load it. */

const CLOCK = /^(CERT_HAS_EXPIRED|CERT_NOT_YET_VALID)$/;
const BLOCKED = /CERT|SELF_SIGNED|UNABLE_TO_|^ERR_TLS|^ERR_SSL|^EPROTO$/;
const TIMEOUT = /^(ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT)$/;
const NOT_FOUND = /^(ENOTFOUND|EAI_AGAIN|EAI_NONAME|EAI_FAIL)$/;
const NO_NETWORK = /^(ENETUNREACH|EHOSTUNREACH|ENETDOWN|EADDRNOTAVAIL)$/;
const REFUSED = /^ECONNREFUSED$/;
const DROPPED = /^(ECONNRESET|EPIPE|ECONNABORTED|UND_ERR_SOCKET|UND_ERR_CLOSED|ERR_STREAM_PREMATURE_CLOSE)$/;

/* The error, what caused it, and so on down; a connection tried over several
   addresses fails with an AggregateError that holds each try. */
function causes(e) {
  const out = [], seen = new Set(), todo = [e];
  while (todo.length && out.length < 12) {
    const x = todo.shift();
    if (!x || typeof x !== 'object' || seen.has(x)) continue;
    seen.add(x); out.push(x);
    if (x.cause) todo.push(x.cause);
    if (Array.isArray(x.errors)) todo.push(...x.errors.slice(0, 4));
  }
  return out;
}

/** 'clock' | 'blocked' | 'timeout' | 'notfound' | 'nonetwork' | 'refused' |
    'dropped' | 'unknown' for a failed connection, '' for any other error. */
export function netKind(e) {
  const all = causes(e);
  const codes = all.map((x) => (typeof x.code === 'string' ? x.code : '')).filter(Boolean);
  for (const [kind, re] of [['clock', CLOCK], ['blocked', BLOCKED], ['timeout', TIMEOUT], ['notfound', NOT_FOUND],
    ['nonetwork', NO_NETWORK], ['refused', REFUSED], ['dropped', DROPPED]]) {
    if (codes.some((c) => re.test(c))) return kind;
  }
  if (all.some((x) => x.name === 'TimeoutError' || x.name === 'AbortError' || /Timeout/.test(x.constructor && x.constructor.name))) return 'timeout';
  /* fetch's own wrapper, and the Claude library's connection error. */
  if (all.some((x) => (x instanceof TypeError && /fetch failed|network/i.test(x.message)) || /^APIConnection/.test(x.constructor && x.constructor.name))) return 'unknown';
  return '';
}

export const isNetError = (e) => netKind(e) !== '';

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/* `name` is what to call the far end: "Cocoon Cloud", "Gemini", or the
   address someone typed. `typed`: an address from Settings, which may itself
   be wrong. `local`: a server on this computer (Ollama, LM Studio). */
export function netMessage(e, name, { typed = false, local = false } = {}) {
  switch (netKind(e)) {
    case 'clock':
      return `The secure connection to ${name} failed because its certificate looks out of date. Check that this computer’s date and time are right.`;
    case 'blocked':
      return typed && !local
        ? `${cap(name)} sent a security certificate this computer doesn’t trust. If it’s your own server, give it a proper certificate. On hotel, office or café Wi-Fi, open any website to sign in, or try another network.`
        : `Your network is getting in the way of the secure connection to ${name}. On hotel, office or café Wi-Fi, open any website in your browser to sign in; otherwise try another network.`;
    case 'timeout':
      return `${cap(name)} took too long to answer. Try again in a moment; if it keeps happening, the connection may be slow.`;
    case 'notfound':
      return typed
        ? `Couldn’t find ${name}. Check the address, and that you’re connected to the internet.`
        : `Couldn’t find ${name}. Check that you’re connected to the internet.`;
    case 'nonetwork':
      return `This computer isn’t connected to the internet, so ${name} can’t be reached.`;
    case 'refused':
      return local
        ? `Nothing is answering at ${name}. Is Ollama or LM Studio running?`
        : `${cap(name)} refused the connection. It may be down for a moment; try again shortly.`;
    case 'dropped':
      return `The connection to ${name} dropped. Check your internet connection and try again.`;
    default:
      return local
        ? `Could not reach ${name}. Is Ollama or LM Studio running?`
        : `Could not reach ${name}. Check your internet connection.`;
  }
}

/* An address's host, to name a server someone typed. */
export function hostName(base) {
  try { return new URL(base).host; } catch { return String(base || 'the server'); }
}
export const isLocal = (base) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(hostName(base));
