const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { _electron } = require('playwright');
const { setTimeout: wait } = require('node:timers/promises');

async function editor(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'yingchuang-save-'));
  const data = path.join(root, '应用数据'), folder = path.join(root, '壁纸');
  const file = path.join(data, '映窗.json'), title = '作品保存测试壁纸';
  let app;
  t.after(async () => {
    await fs.rm(file + '.writing', { recursive: true, force: true });
    try { await app?.close(); }
    finally { await fs.rm(root, { recursive: true, force: true }); }
  });
  await Promise.all([fs.mkdir(data), fs.mkdir(folder)]);
  await fs.writeFile(path.join(folder, '原图.png'), Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAen63NgAAAAASUVORK5CYII=', 'base64'));
  await fs.writeFile(path.join(folder, 'project.json'), JSON.stringify({ type: 'image', title, file: '原图.png',
    general: { properties: { label: { type: 'textinput', text: '自定义文字', value: '原值' } } } }));
  await fs.writeFile(file, JSON.stringify({ version: 2, settings: { roots: [folder], outputDirectory: path.join(root, '导出'),
    update: { auto: false, seenVersion: require('../package.json').version } } }));
  const env = { ...process.env, YINGCHUANG_DATA_DIR: data };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..'), '--no-sandbox'], env });
  const page = await app.firstWindow();
  const themes = await page.evaluate(() => window.yingchuang.bootstrap().then(state => state.themes));
  const id = themes.find(theme => theme.title === title).id;
  const saved = async () => JSON.parse(await fs.readFile(file, 'utf8')).projects?.[id]?.properties?.label;
  const open = async () => {
    await page.getByRole('button', { name: '编辑 ' + title, exact: true }).click();
    await page.getByRole('tab', { name: '壁纸设置', exact: true }).click();
    return page.getByRole('textbox', { name: '自定义文字' });
  };
  const input = await open();
  await input.fill('已落盘');
  for (let i = 0; i < 60 && await saved() !== '已落盘'; i++) await wait(100);
  assert.equal(await saved(), '已落盘');
  return { app, page, id, file, input, saved, open };
}

test('自动保存写盘失败会提示，恢复写入后关闭编辑器保存修改', async t => {
  const { page, id, file, input, saved, open } = await editor(t);
  await fs.mkdir(file + '.writing');
  await input.fill('恢复后保存');
  await page.getByText(/^保存失败：/).waitFor();
  assert.equal(await saved(), '已落盘');
  assert.equal(await page.evaluate(id => window.yingchuang.detail(id).then(value => value.project.properties.label), id), '已落盘');
  const close = page.getByRole('button', { name: '关闭编辑器' });
  await close.click();
  await close.waitFor();
  await fs.rmdir(file + '.writing');
  await close.click();
  await close.waitFor({ state: 'hidden' });
  assert.equal(await saved(), '恢复后保存');
  assert.equal(await (await open()).inputValue(), '恢复后保存');
});

test('改完后立即走原生窗口关闭路径，最后一笔编辑仍先写回磁盘', async t => {
  const { app, input, saved } = await editor(t);
  await input.fill('关闭前的最后修改');
  const closed = app.waitForEvent('close', { timeout: 10000 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await closed;
  assert.equal(await saved(), '关闭前的最后修改');
});
