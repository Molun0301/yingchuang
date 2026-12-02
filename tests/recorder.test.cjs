const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs/promises');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const launches = new EventEmitter(), handlers = new Map();
let windowId = 0;
class TestWindow {
  constructor() {
    this.webContents = Object.assign(new EventEmitter(), { id: ++windowId, setWindowOpenHandler() {}, setAudioMuted() {} });
  }
  isDestroyed() { return Boolean(this.destroyed); }
  destroy() { this.destroyed = true; }
  async loadURL() { launches.emit('window', this); }
}
const originalLoad = Module._load;
Module._load = function (name, ...rest) {
  if (name === 'electron') return { BrowserWindow: TestWindow, ipcMain: { handle: (name, fn) => handlers.set(name, fn) } };
  return originalLoad.call(this, name, ...rest);
};
let recorder;
try { recorder = require('../desktop/recorder.cjs'); } finally { Module._load = originalLoad; }
recorder.installRecorderHandlers();

test('磁盘写满时逐层烘焙立即结束并关闭窗口', { skip: process.platform !== 'linux' }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'yingchuang-bake-error-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, '一层');
  await fs.mkdir(dir);
  await fs.symlink('/dev/full', path.join(dir, 'frames.rgba.gz'));
  const opened = once(launches, 'window');
  const result = assert.rejects(recorder.bake({
    tasks: [{ job: { mode: 'bake', targets: [1], crop: { width: 16, height: 16 }, patch: {} }, dirs: { 1: dir } }],
    rendererUrl: 'test:', onProgress() {},
  }), { code: 'ENOSPC' });
  const [window] = await opened;
  const event = { sender: window.webContents };
  await handlers.get('recorder-layer')(event, { id: 1, width: 16, height: 16, count: 2, fade: 0 });
  await handlers.get('recorder-frame')(event, new Uint8Array(16 * 16 * 4)).catch(() => {});
  await result;
  assert(window.isDestroyed());
  await assert.rejects(fs.access(dir), { code: 'ENOENT' });
});
