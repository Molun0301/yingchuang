// 用同一张图的少量索引记录，在真实桌面窗口验证滚动、键盘选择和筛选。
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const { _electron } = require('playwright');
const { Store } = require('../desktop/store.cjs');

async function check() {
  const root = path.resolve(__dirname, '..');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'yingchuang-grid-'));
  const data = path.join(temp, 'data'), library = path.join(temp, 'library');
  const label = '映窗网格测试-', count = 48;
  let app;
  try {
    const store = new Store(data);
    store.update(({settings}) => Object.assign(settings, {
      roots: [library], outputDirectory: path.join(temp, 'output'),
      update: { auto: false, seenVersion: require('../package.json').version },
    }));
    await fs.mkdir(library);
    await fs.copyFile(path.join(root, 'build/icon.png'), path.join(library, 'cover.png'));
    await fs.writeFile(path.join(library, 'cover.gif'), Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'));
    for (let i = 0; i < count; i++) {
      const folder = path.join(library, String(i));
      await fs.mkdir(folder);
      await fs.writeFile(path.join(folder, 'project.json'), JSON.stringify({
        title: label + String(i).padStart(2, '0'), type: 'image', file: '../cover.png', preview: i === 0 ? '../cover.gif' : '../cover.png',
      }));
    }
    const env = { ...process.env, YINGCHUANG_DATA_DIR: data };
    delete env.ELECTRON_RUN_AS_NODE;
    const packaged = process.env.YINGCHUANG_PACKAGED_APP;
    app = await _electron.launch(packaged ? { executablePath: path.resolve(packaged), args: [], env } : { args: [root], env });
    const page = await app.firstWindow(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const resize = async (width, height) => {
      await app.evaluate(({BrowserWindow}, size) => BrowserWindow.getAllWindows()[0].setSize(...size), [width, height]);
      await page.waitForFunction(size => innerWidth === size[0] && innerHeight === size[1], [width, height]);
    };
    await resize(960, 640);
    const search = page.getByPlaceholder('搜索壁纸');
    await search.fill(label);
    const total = n => page.locator('.page-header p').filter({hasText: new RegExp('^' + n + ' 张')}).waitFor();
    await total(count);
    const cards = page.locator('.wallpaper-card'), scroll = page.locator('.library-scroll');
    const first = cards.first(), last = cards.last();
    await first.waitFor();
    await page.waitForFunction(() => document.querySelector('.wallpaper-card img')?.naturalWidth);
    const stats = await page.locator('.wallpaper-grid').evaluate(node => ({
      cards: node.childElementCount, elements: node.querySelectorAll('*').length,
      height: node.parentElement.scrollHeight,
    }));
    console.log('960×640，48 条记录', stats);
    assert(stats.cards > 0 && stats.cards < count / 2);
    await first.locator('.card-select').click();
    await scroll.evaluate(node => node.scrollTop = node.scrollHeight);
    await page.waitForFunction(() => {
      const host = document.querySelector('.library-scroll');
      const box = document.querySelector('.wallpaper-card:last-child').getBoundingClientRect();
      return box.bottom <= host.getBoundingClientRect().bottom && box.top > host.getBoundingClientRect().top;
    });
    await last.locator('.card-select').click({modifiers:['Shift']});
    await page.getByText('已选 48 张').waitFor();
    await page.keyboard.press('Escape');
    await search.fill(label+'00');
    await total(1);
    await cards.locator('.motion-cover canvas').waitFor();
    await cards.locator('.card-picture').hover();
    await cards.locator('.motion-cover img').waitFor();
    await search.hover();
    await cards.locator('.motion-cover img').waitFor({state:'detached'});
    await cards.locator('.card-favorite').click();
    await cards.locator('.card-favorite.saved').waitFor();
    await search.fill(label);
    await total(count);
    await page.getByRole('button', {name:'切换为紧凑卡片'}).click();
    await resize(1280, 800);
    await page.getByRole('button', {name:'多选'}).click();
    await page.getByRole('button', {name:'全选', exact:true}).click();
    await page.getByText('已选 48 张').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('[data-nav=favorites]').click();
    await total(1);
    assert.equal(await cards.locator('h3').innerText(), label+'00');
    await page.locator('[data-nav=library]').click();
    await search.fill(label+'01');
    await total(1);
    await cards.locator('.card-favorite').click();
    await cards.locator('.card-favorite.saved').waitFor();
    await page.locator('[data-nav=favorites]').click();
    await total(2);
    await page.keyboard.press('Control+a');
    await page.getByRole('button', {name:'转换 2 张'}).click();
    await page.locator('[data-nav=builds]').click();
    await page.waitForFunction(() => document.querySelectorAll('.build-card').length===2 || document.querySelector('.queue-error'));
    assert.deepEqual(await page.locator('.queue-error').allTextContents(), []);
    assert.equal((await fs.readdir(path.join(temp,'output'))).filter(file=>file.endsWith('.mrc')).length, 2);
    await page.getByRole('button', {name:'还原差异 '+label+'00'}).click();
    await page.getByRole('dialog', {name:'还原差异'}).waitFor();
    console.log('两项真实导出与成品报告通过');
    assert.deepEqual(errors, []);
    console.log('滚动、跨屏选择、搜索、密度、全选和收藏通过');
  } finally {
    await app?.close();
    await fs.rm(temp, {recursive:true, force:true});
  }
}
check().catch(error => { console.error(error); process.exitCode = 1; });
