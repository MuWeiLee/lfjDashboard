// 静态服务器 + 数据刷新接口
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 8899;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };

let refreshing = null;   // 进行中的刷新任务（Promise），避免重复触发
let lastResult = null;   // 最近一次刷新结果，供前端轮询
let refreshingPage = null;

function runRefresh(page) {
  if (refreshing) return refreshing;
  refreshingPage = page;
  refreshing = new Promise((resolve) => {
    execFile('node', [join(ROOT, 'refresh.mjs'), page], { cwd: ROOT, maxBuffer: 1 << 26, timeout: 600000 }, (err, stdout, stderr) => {
      refreshing = null;
      const log = (stdout || '') + (stderr || '');
      if (err) {
        const quota = /QUOTA_EXHAUSTED|余额|积分|额度/.test(log);
        lastResult = { ok: false, page, quota, error: quota ? 'Wind 账户积分余额不足，数据未更新。请充值后重试。' : String(err.message || err), log };
        return resolve(lastResult);
      }
      lastResult = { ok: true, page, log };
      resolve(lastResult);
    });
  });
  return refreshing;
}

createServer(async (req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  // 刷新数据接口：?page=temp|fund|rotate|option|risk|macro|all，立即返回 202，前端轮询状态
  if (url === '/api/refresh') {
    const page = (new URL(req.url, 'http://x').searchParams.get('page') || 'all').toLowerCase();
    const started = !refreshing;
    runRefresh(page);
    res.writeHead(202, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, started, page }));
  }
  // 刷新状态查询（供前端轮询）
  if (url === '/api/refresh/status') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ running: !!refreshing, page: refreshingPage, result: refreshing ? null : lastResult }));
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
