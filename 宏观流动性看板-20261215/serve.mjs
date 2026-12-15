// 静态服务器 + 数据刷新接口
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 8899;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };

function runRefresh() {
  return new Promise((resolve) => {
    execFile('node', [join(ROOT, 'refresh.mjs')], { cwd: ROOT, maxBuffer: 1 << 26, timeout: 300000 }, (err, stdout, stderr) => {
      if (err) return resolve({ ok: false, error: String(err.message || err), log: (stdout || '') + (stderr || '') });
      resolve({ ok: true, log: stdout });
    });
  });
}

createServer(async (req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  // 刷新数据接口
  if (url === '/api/refresh') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    const r = await runRefresh();
    return res.end(JSON.stringify(r));
  }
  try {
    let p = url;
    if (p === '/') p = '/index.html';
    const fp = join(ROOT, p);
    const buf = await readFile(fp);
    res.writeHead(200, { 'Content-Type': MIME[extname(fp)] || 'application/octet-stream' });
    res.end(buf);
  } catch (e) { res.writeHead(404); res.end('404 ' + req.url); }
}).listen(PORT, () => console.log(`serving on http://localhost:${PORT}`));
