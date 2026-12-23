/**
 * 极简 Chrome DevTools Protocol 客户端（Node 24 自带 WebSocket / fetch）。
 * 仅用于本地端到端验收，不参与线上页面。
 */
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_ENDPOINT = 'http://127.0.0.1:9222';

export class CDP {
  constructor(endpoint = DEFAULT_ENDPOINT) {
    this.endpoint = endpoint.replace(/\/$/, '');
    this.ws = null;
    this.seq = 0;
    this.pending = new Map();
    this.events = new Map();
    this.targetId = null;
  }

  async openPage(url = 'about:blank') {
    const res = await fetch(`${this.endpoint}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });
    if (!res.ok) throw new Error(`CDP /json/new failed: ${res.status} ${await res.text()}`);
    const target = await res.json();
    this.targetId = target.id;
    this.ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const message = JSON.parse(typeof event.data === 'string' ? event.data : event.data.toString());
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message}`));
        else pending.resolve(message.result);
      } else if (message.method) {
        const listeners = this.events.get(message.method) || [];
        listeners.forEach((listener) => listener(message.params));
        const any = this.events.get('*') || [];
        any.forEach((listener) => listener(message));
      }
    });
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Log.enable');
    this.errors = [];
    this.events.set('Runtime.exceptionThrown', [(params) => {
      this.errors.push(params.exceptionDetails?.text || 'Runtime exception');
    }]);
    this.events.set('Log.entryAdded', [(params) => {
      if (params.entry?.level === 'error') this.errors.push(`${params.entry.text} ${params.entry.url || ''}`);
    }]);
    return this;
  }

  on(method, listener) {
    const list = this.events.get(method) || [];
    list.push(listener);
    this.events.set(method, list);
  }

  waitForEvent(method, timeout = 10000) {
    return new Promise((resolve, reject) => {
      const handler = (params) => {
        clearTimeout(timer);
        const list = this.events.get(method) || [];
        this.events.set(method, list.filter((item) => item !== handler));
        resolve(params);
      };
      const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${method}`)), timeout);
      const list = this.events.get(method) || [];
      list.push(handler);
      this.events.set(method, list);
    });
  }

  send(method, params = {}) {
    if (!this.ws || this.ws.readyState !== 1) return Promise.reject(new Error('CDP socket not open'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression, options = {}) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: options.userGesture ?? true,
      ...options,
    });
    if (result.exceptionDetails) {
      throw new Error(`evaluate failed: ${result.exceptionDetails.text} ${result.exceptionDetails.exception?.description || ''}`);
    }
    return result.result?.value;
  }

  async setViewport(width, height, { mobile = false, deviceScaleFactor = 1 } = {}) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor,
      mobile,
      screenWidth: width,
      screenHeight: height,
    });
    if (mobile) {
      await this.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      await this.send('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' });
    } else {
      await this.send('Emulation.setTouchEmulationEnabled', { enabled: false });
      await this.send('Emulation.setEmitTouchEventsForMouse', { enabled: false });
    }
  }

  async goto(url, { waitForSelector = '#hand .card', timeout = 10000 } = {}) {
    const loaded = this.waitForEvent('Page.loadEventFired', timeout).catch(() => null);
    await this.send('Page.navigate', { url });
    await loaded;
    await this.waitFor(waitForSelector, timeout);
    await this.evaluate('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true');
    await this.sleep(250);
  }

  async waitFor(selector, timeout = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const exists = await this.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
      if (exists) return true;
      await this.sleep(80);
    }
    throw new Error(`waitFor selector timeout: ${selector}`);
  }

  async waitForFunction(expression, timeout = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (await this.evaluate(`Boolean(${expression})`)) return true;
      await this.sleep(80);
    }
    throw new Error(`waitForFunction timeout: ${expression}`);
  }

  async click(selector) {
    const rect = await this.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`);
    if (!rect) throw new Error(`click target missing: ${selector}`);
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    return rect;
  }

  async tap(selector) {
    const rect = await this.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`);
    if (!rect) throw new Error(`tap target missing: ${selector}`);
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: rect.x, y: rect.y, id: 1 }] });
    await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    return rect;
  }

  async typeText(text) {
    await this.send('Input.insertText', { text });
  }

  async pressKey(key, { code = key, keyCode = 0, modifiers = 0, text } = {}) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers, text });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers });
  }

  async screenshot(filePath, { fullPage = false } = {}) {
    const params = { format: 'png', fromSurface: true, captureBeyondViewport: fullPage };
    if (fullPage) {
      const metrics = await this.send('Page.getLayoutMetrics');
      params.clip = { x: 0, y: 0, width: metrics.cssContentSize.width, height: metrics.cssContentSize.height, scale: 1 };
    }
    const shot = await this.send('Page.captureScreenshot', params);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, Buffer.from(shot.data, 'base64'));
    return filePath;
  }

  async close() {
    try {
      if (this.targetId) await fetch(`${this.endpoint}/json/close/${this.targetId}`).catch(() => {});
    } catch { /* ignore */ }
    try { this.ws?.close(); } catch { /* ignore */ }
  }

  sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
