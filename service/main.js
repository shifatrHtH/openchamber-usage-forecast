import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createReader } from './reader.js';

const port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
const token = process.env.OPENCHAMBER_SERVICE_TOKEN;
if (!token || !Number.isInteger(port) || port < 1 || port > 65535) throw Error('Start through OpenChamber.');

// Local desktop only. No URL, path, port, credentials or request headers
// can be supplied by the iframe. Never send the service token upstream.
async function desktopReader() {
  const config = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  const settings = await readFile(join(config, 'openchamber', 'settings.json'), 'utf8');
  const desktopPort = JSON.parse(settings).desktopLocalPort;
  if (!Number.isInteger(desktopPort) || desktopPort < 1 || desktopPort > 65535 || desktopPort === port) throw Error('Desktop unavailable');
  const get = async path => {
    const response = await fetch(`http://127.0.0.1:${desktopPort}${path}`, {
      redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(8000),
    });
    if (!response.ok || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')) {
      await response.body?.cancel();
      throw Error('No reading');
    }
    // Bound decoded bytes, including responses without a Content-Length header.
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > 2 * 1024 * 1024) throw Error('Reading too large');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  };
  const read = createReader(get);
  return async () => {
    const { guests } = await get('/api/guests');
    if (!guests?.some(g => g.id === 'usage-forecast' && g.service?.granted === true && g.enabled === true)) throw Error('Desktop unavailable');
    return read();
  };
}

let reader;
export const server = http.createServer(async (req, res) => {
  function reply(code, body) {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }
  if (req.headers.authorization !== `Bearer ${token}`) return reply(401, {});
  if (req.method !== 'GET') return reply(405, {});
  if (req.url === '/health') return reply(200, { ok: true });
  if (req.url !== '/snapshot') return reply(404, {});
  try {
    reader ??= desktopReader();
    const load = await reader;
    reply(200, await load());
  } catch {
    reader = undefined;
    reply(503, { error: 'desktop_unavailable' });
  }
}).listen(port, '127.0.0.1');
