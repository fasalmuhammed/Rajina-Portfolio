// Zero-dependency static dev server with live reload.
// Usage: npm run dev   (PORT=4000 npm run dev to change the port)
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PORT = +process.env.PORT || 5500;
const RELOAD = !process.argv.includes('--no-reload');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.woff2': 'font/woff2',
};

const clients = new Set();
const RELOAD_SNIPPET = `<script>new EventSource('/__reload').onmessage=()=>location.reload()</script>`;

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);

  if (RELOAD && url === '/__reload') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('retry: 1000\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }

  let file = path.join(ROOT, url);
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');

  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('404 — not found'); return; }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    if (RELOAD && ext === '.html') data = data.toString().replace('</body>', RELOAD_SNIPPET + '</body>');
    res.end(data);
  });
});

if (RELOAD) {
  let timer;
  for (const dir of ['', 'css', 'js', 'assets']) {
    const full = path.join(ROOT, dir);
    if (!fs.existsSync(full)) continue;
    fs.watch(full, (_, name) => {
      if (!name || name.startsWith('.')) return;
      clearTimeout(timer);
      timer = setTimeout(() => { for (const c of clients) c.write('data: reload\n\n'); }, 120);
    });
  }
}

server.on('error', e => {
  if (e.code === 'EADDRINUSE') console.error(`\n  Port ${PORT} is busy — try:  PORT=${PORT + 1} npm run dev\n`);
  else console.error(e);
  process.exit(1);
});

server.listen(PORT, () => {
  console.log(`\n  ✿ Rajina's portfolio is running\n\n  ➜  Local:   http://localhost:${PORT}/\n${RELOAD ? '  ➜  Live reload is on — save a file and the page refreshes\n' : ''}`);
});
