const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs/promises');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { gunzipSync } = require('node:zlib');
const { createPipeline } = require('../desktop/pipeline.cjs');
const { ConversionQueue } = require('../desktop/queue.cjs');
const { model } = require('../desktop/projects.cjs');
const devices = require('../desktop/devices.json');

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

test('编码进程提前退出会结束录制和帧写入，并返回进程的错误', { timeout: 6000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'yingchuang-record-error-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const opened = once(launches, 'window');
  const result = assert.rejects(recorder.record({
    // 使用会立即拒绝编码参数的真实子进程，保留标准输入、错误和退出事件。
    ffmpeg: process.execPath, output: path.join(root, '录制.mp4'), rendererUrl: 'test:', signal: t.signal,
    job: { mode: 'step', crop: { width: 320, height: 240 }, frames: 120, fps: 30, fade: 0 }, onProgress() {},
  }), /视频编码未完成：.*bad option/);
  const [window] = await opened;
  const event = { sender: window.webContents };
  const frame = new Uint8Array(320 * 240 * 4);
  const feed = (async () => {
    for (let i = 0; i < 120; i++) await handlers.get('recorder-frame')(event, frame);
  })();
  await assert.rejects(feed);
  await result;
  assert(window.isDestroyed());
  assert.deepEqual(await fs.readdir(root), []);
});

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

test('取消同尺寸机型的并行烘焙后，另一项完成并发布可复用的帧缓存', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'yingchuang-bake-cancel-'));
  const source = path.join(root, 'scene.json'), cache = path.join(root, 'cache');
  const texture = path.join(root, 'texture.png');
  const scene = { objects: [{ id: 1, image: 'models/layer.json', origin: '160 90 0' }] };
  await fs.writeFile(source, JSON.stringify(scene));
  await fs.writeFile(texture, '原贴图');
  const theme = { id: '场景', title: '场景', type: 'scene', source, available: true };
  const selected = ['xiaomi-17-pro-max', 'xiaomi-18-pro-max'].map(id => devices.find(device => device.id === id));
  const exported = [];
  const runWorker = async input => {
    if (input.operation === 'inspect') return { sourceSize: [320, 180], renderable: true, daytimeLayerIds: [],
      scriptInput: { scene, properties: {}, width: 320, height: 180, clockLayerIds: [] } };
    if (input.operation === 'layer-plans') return [{ targets: [{ id: 1, kind: 'image' }], adjust: [] }];
    assert.equal(input.operation, 'export');
    const { dir } = input.baked[1];
    assert.equal(gunzipSync(await fs.readFile(path.join(dir, 'frames.rgba.gz'))).length, 2 * 16 * 16 * 4);
    assert.equal(JSON.parse(await fs.readFile(path.join(dir, 'baked.json'), 'utf8')).dir, dir);
    exported.push(dir);
    return {};
  };
  const pipeline = createPipeline({ userData: root, workers: { runWorker }, resources: { rendererUrl: () => 'test:' },
    liveTheme: () => ({}), recorder, currentDevice: () => selected[0] });
  const queue = new ConversionQueue(pipeline.exportWallpaper, 2);
  t.after(async () => {
    queue.cancel();
    await queue.whenIdle();
    await fs.rm(root, { recursive: true, force: true });
  });
  const windows = [], opened = Promise.withResolvers(), cancelled = Promise.withResolvers();
  const observe = window => { windows.push(window); if (windows.length === 2) opened.resolve(); };
  launches.on('window', observe);
  t.after(() => launches.off('window', observe));
  const inputs = selected.map(device => ({ theme, project: model.create({ hasClock: false }), device, mode: 'layers' }));
  const [first] = queue.add(inputs);
  await opened.promise;
  const meta = { id: 1, width: 16, height: 16, count: 2, fade: 0, fps: 15, bbox: [0, 0, 16, 16] };
  const frame = new Uint8Array(16 * 16 * 4);
  for (const window of windows) {
    const event = { sender: window.webContents };
    await handlers.get('recorder-layer')(event, meta);
    await handlers.get('recorder-frame')(event, frame);
  }
  assert.deepEqual(await fs.readdir(path.join(cache, 'bakes')), []);
  queue.on('change', items => { if (items[0].status === 'cancelled') cancelled.resolve(); });
  queue.cancel(first.id);
  await cancelled.promise;
  const remaining = windows.find(window => !window.isDestroyed());
  const event = { sender: remaining.webContents };
  await handlers.get('recorder-frame')(event, frame);
  await handlers.get('recorder-done')(event);
  await queue.whenIdle();
  assert.deepEqual(queue.snapshot().map(item => item.status), ['cancelled', 'done']);

  queue.add([inputs[0]]);
  await queue.whenIdle();
  assert.equal(queue.snapshot()[2].status, 'done');
  assert.equal(windows.length, 2);
  assert.equal(exported.length, 2);
  assert.equal(exported[0], exported[1]);
  assert.deepEqual(await fs.readdir(cache), ['bakes']);

  // 保留同一个 scene.json，修改贴图后要重新烘焙。
  await fs.writeFile(texture, '换了一张贴图');
  const refreshed = once(launches, 'window');
  queue.add([inputs[0]]);
  const [freshWindow] = await refreshed;
  const freshEvent = { sender: freshWindow.webContents };
  await handlers.get('recorder-layer')(freshEvent, meta);
  await handlers.get('recorder-frame')(freshEvent, frame);
  await handlers.get('recorder-frame')(freshEvent, frame);
  await handlers.get('recorder-done')(freshEvent);
  await queue.whenIdle();
  assert.equal(queue.snapshot()[3].status, 'done');
  assert.notEqual(exported[2], exported[0]);
});
