// A stand-in for `observatory serve`'s `/ws` (src-tauri/src/serve), for tests:
// a WebSocket server on 127.0.0.1 written with node:http alone, answering
// {id, cmd, args} with what `answer(cmd, args, socket)` returns
// ({ok} or {err}), and able to push {event, payload} and drop every socket.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function frame(text) {
  const body = Buffer.from(text);
  const n = body.length;
  const head = n < 126 ? Buffer.from([0x81, n]) : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255]) : null;
  if (!head) throw new Error('frame too big for the fake hub');
  return Buffer.concat([head, body]);
}

/** Text frames out of a buffer of client (masked) frames; the rest stays. */
function readFrames(buf, onText, onClose) {
  while (buf.length >= 2) {
    const op = buf[0] & 0x0f;
    let len = buf[1] & 0x7f;
    let at = 2;
    if (len === 126) {
      if (buf.length < 4) break;
      len = buf.readUInt16BE(2);
      at = 4;
    } else if (len === 127) {
      if (buf.length < 10) break;
      len = Number(buf.readBigUInt64BE(2));
      at = 10;
    }
    if (buf.length < at + 4 + len) break;
    const mask = buf.subarray(at, at + 4);
    const data = Buffer.from(buf.subarray(at + 4, at + 4 + len));
    for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
    buf = buf.subarray(at + 4 + len);
    if (op === 1) onText(data.toString());
    else if (op === 8) onClose();
  }
  return buf;
}

export async function fakeHub(answer) {
  const sockets = new Set();
  const seen = { origins: [], protocols: [], requests: [] };
  const server = createServer((_, res) => res.writeHead(404).end());
  server.on('upgrade', (req, sock) => {
    seen.origins.push(req.headers.origin ?? null);
    const offered = req.headers['sec-websocket-protocol'] ?? null;
    seen.protocols.push(offered);
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + GUID).digest('base64');
    // As serve answers a paired socket: `observatory`, never the token.
    const proto = offered ? 'Sec-WebSocket-Protocol: observatory\r\n' : '';
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n${proto}\r\n`);
    const client = {
      send: (obj) => sock.writable && sock.write(frame(JSON.stringify(obj))),
      emit: (event, payload) => client.send({ event, payload }),
    };
    sockets.add(sock);
    let buf = Buffer.alloc(0);
    sock.on('data', (chunk) => {
      buf = readFrames(Buffer.concat([buf, chunk]), (text) => {
        const { id, cmd, args } = JSON.parse(text);
        seen.requests.push({ cmd, args });
        Promise.resolve(answer(cmd, args ?? {}, client)).then((r) => client.send({ id, ...(r ?? { ok: null }) }));
      }, () => sock.end());
    });
    sock.on('close', () => sockets.delete(sock));
    sock.on('error', () => {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    url: `ws://127.0.0.1:${port}/ws`,
    seen,
    /** Every socket open now. */
    count: () => sockets.size,
    /** Drop every socket, as a restart or a lost network would. */
    dropAll: () => sockets.forEach((s) => s.destroy()),
    /** Close every socket with `code`, as serve does when it unpairs one (4401). */
    closeAll: (code) =>
      sockets.forEach((s) => {
        const body = Buffer.from([0x88, 2, code >> 8, code & 255]);
        s.write(body);
        s.end();
      }),
    close: () => new Promise((r) => {
      sockets.forEach((s) => s.destroy());
      server.close(r);
    }),
  };
}
