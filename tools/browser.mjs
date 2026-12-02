// Drive a real (headless) Edge/Chrome over the DevTools protocol: load the game, run JS in it, take screenshots, collect console errors.
//   const b = await launch('http://127.0.0.1:5173/'); await b.eval('__game.openCustomizer()'); await b.shot('x.png'); await b.close();
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';

const BROWSERS = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch(url, { width = 1280, height = 720, port = 9333 + Math.floor(Math.random() * 500), extra = [] } = {}) {
  const exe = process.env.BROWSER || BROWSERS.find(existsSync);
  if (!exe) throw new Error('no Edge/Chrome found (set BROWSER)');
  const proc = spawn(exe, ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', `--remote-debugging-port=${port}`, `--window-size=${width},${height}`, '--user-data-dir=' + process.env.TEMP + '\\fth-prof-' + port + '-' + Date.now(), '--no-first-run', ...extra, 'about:blank'], { stdio: 'ignore' });
  let targets = null;
  for (let i = 0; i < 60 && !targets; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); } catch { await sleep(250); } }
  const page = targets?.find((t) => t.type === 'page');
  if (!page) throw new Error('browser did not start');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pending = new Map(); const logs = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) logs.push(`${m.params.type}: ${m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 400)}`);
    else if (m.method === 'Runtime.exceptionThrown') logs.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 500));
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  const api = {
    logs,
    send,
    async eval(expr, awaitPromise = true) {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise });
      if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
      return r.result.result.value;
    },
    async waitFor(expr, ms = 60000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await api.eval(expr)) return true; } catch { /* page still loading */ } await sleep(300); } throw new Error('timeout waiting for ' + expr); },
    async shot(path) { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(path, Buffer.from(r.result.data, 'base64')); return path; },
    async key(key, code = key) { await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code }); },
    sleep,
    async close() { try { ws.close(); } catch { /* ignore */ } proc.kill(); },
  };
  return api;
}
