// Локальный сервер для просмотра сайта на своём компьютере: npm start → http://localhost:3000
// На хостинге Vercel этот файл не используется (там работает api/lead.js).
import { createServer } from 'node:http';
import { readFile, appendFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleLead } from './lib/lead.js';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const SITE = join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = new Set(['.html', '.css', '.js', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.avif', '.ico', '.txt', '.xml', '.webmanifest']);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

// Если Telegram ещё не настроен — заявка печатается в консоль и сохраняется в leads.local.jsonl
async function saveLocally(lead, id, text) {
  console.log(`\n=== Заявка ${id} (Telegram не настроен, сохранена локально) ===\n${text.replace(/<[^>]+>/g, '')}\n`);
  await appendFile(join(ROOT, 'leads.local.jsonl'), JSON.stringify({ id, ...lead }) + '\n');
}

function readBody(req, limit = 20_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const send = (res, status, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === '/api/lead') {
    if (req.method !== 'POST') return send(res, 405, { ok: false });
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return send(res, 400, { ok: false, message: 'Неверный формат данных' });
    }
    const result = await handleLead({
      body,
      ip: req.socket.remoteAddress,
      origin: req.headers.origin,
      fallback: saveLocally,
    });
    return send(res, result.status, result.body);
  }

  // Статические файлы из папки public (только разрешённые типы, без выхода за её пределы)
  let path = decodeURIComponent(url.pathname);
  if (path.endsWith('/')) path += 'index.html';
  else if (!extname(path)) path += '.html'; // /privacy → privacy.html, как на Vercel
  const file = normalize(join(SITE, path));
  const ext = extname(file).toLowerCase();
  if (!file.startsWith(SITE) || !PUBLIC.has(ext)) {
    return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
  }
  try {
    send(res, 200, await readFile(file), TYPES[ext]);
  } catch {
    try {
      send(res, 404, await readFile(join(SITE, '404.html')), TYPES['.html']);
    } catch {
      send(res, 404, 'Not found', 'text/plain; charset=utf-8');
    }
  }
}).listen(PORT, () => {
  const tg = process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID;
  console.log(`Сайт запущен: http://localhost:${PORT}`);
  console.log(tg ? 'Заявки уходят в Telegram ✅' : 'Telegram не настроен — заявки сохраняются в leads.local.jsonl');
});
