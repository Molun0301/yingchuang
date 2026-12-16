const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { createFeatureIndex } = require('../desktop/features.cjs');
const { createLibrary } = require('../desktop/library.cjs');
const { installIpc } = require('../desktop/ipc.cjs');
const { Store } = require('../desktop/store.cjs');
const { Projects, model } = require('../desktop/projects.cjs');
const { ConversionQueue } = require('../desktop/queue.cjs');

async function temporary(t) {
  const dir = await fs.mkdtemp(path.join(__dirname, 'perf-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test('可视行覆盖首尾、跨屏跳转、缺文件行和窗口缩放，渲染数量受窗口限制', async () => {
  const { gridLayout, gridRange } = await import('../src/pages/gridLayout.ts');
  const themes = Array.from({length: 65}, (_, i) => ({missingFile: i === 7}));
  for (const width of [560, 950, 1233]) for (const compact of [true, false]) {
    const layout = gridLayout(themes, width, compact);
    const { offsets, columns, height } = layout;
    assert.equal(offsets.length, Math.ceil(themes.length / columns));
    const missing = Math.floor(7 / columns);
    assert.equal(offsets[missing+1]-offsets[missing], offsets[1]+22);
    for (let top = -66; top < height; top += 97) {
      const { start, end } = gridRange(layout, top, 480);
      assert(start >= 0 && end - start <= columns * 10);
      for (const [i, offset] of offsets.entries()) {
        if (offset < top + 480 && (offsets[i+1] || height) > top) assert(start <= i*columns && i*columns < end);
      }
    }
    assert(gridRange(layout, height-480, 480).end >= themes.length);
  }
});

const result = { time: [{id:'1', name:'星空', reason:'读取时间'}], xray: [], schedule: {day:420,night:1170} };
const scene = (id, source='scene.pkg') => ({ id, type:'scene', available:true, source, projectStamp:'a', sourceStamp:'b', engineRoots:[] });

test('目录不等待特效，预设共享识别，扫描与重新启动复用索引，工程和入口分别失效', async t => {
  const dir = await temporary(t), store = new Store(path.join(dir,'data'));
  const base = path.join(dir, 'steamapps/workshop/content/431960/871230');
  const preset = path.join(path.dirname(base), '871231');
  await fs.mkdir(base, {recursive:true});
  await fs.mkdir(preset);
  const project = path.join(base, 'project.json'), pkg = path.join(base, 'scene.pkg');
  await fs.writeFile(project, JSON.stringify({title:'共享场景',type:'scene'}));
  await fs.writeFile(pkg, 'scene');
  await fs.writeFile(path.join(preset,'project.json'), JSON.stringify({dependency:'871230'}));
  store.data.settings.roots = [dir];
  const calls = [], patches = [];
  function open() {
    const library = createLibrary({store, resources:{}, onScan(){}, onChange(){}, onFeatures:patch => patches.push(patch),
      runWorker: async input => {
        calls.push(input.themes.filter(theme => theme.source === pkg));
        return Object.fromEntries(input.themes.map(theme => [theme.id,result]));
      }});
    t.after(() => library.close());
    return library;
  }
  const first = open();
  await first.scan();
  assert(first.current.analyzing);
  assert.equal(first.themeById('871230').features, undefined);
  await nextTurn();
  assert.equal(calls[0].length, 1);
  assert.deepEqual(patches[0].changes['871231'], result);
  assert(!first.current.analyzing);
  const parsed = first.themeById('871230').project;
  await first.scan();
  await nextTurn();
  assert.equal(first.themeById('871230').project, parsed);
  await first.close();
  const second = open();
  await second.scan();
  await nextTurn();
  assert.deepEqual(second.themeById('871230').features, result);
  assert.equal(calls.flat().length, 1);
  await fs.appendFile(pkg, 'changed');
  await second.scan();
  await nextTurn();
  await fs.writeFile(project, JSON.stringify({title:'更新后的共享场景',type:'scene'}));
  await second.scan();
  await nextTurn();
  assert.equal(second.themeById('871231').preset.baseTitle, '更新后的共享场景');
  assert.equal(calls.flat().length, 3);
});

test('分段识别在刷新、关闭后丢弃过期结果，散装材质始终复查', async t => {
  const directory = await temporary(t), requests = [], patches = [];
  const index = createFeatureIndex({directory, onFeatures:p => patches.push(p),
    runWorker: (input, signal, progress) => new Promise(resolve => requests.push({signal,progress,resolve}))});
  await index.ready;
  const start = async revision => {
    const library = {revision, themes:[scene('1','source.json'),scene('2','other.json')]};
    index.start(library);
    await nextTurn();
    return library;
  };
  const first = await start(1);
  requests[0].progress({features:{1:result}});
  assert(first.analyzing);
  assert.equal(first.themes[0].features, result);
  const second = await start(2);
  assert(requests[0].signal.aborted);
  requests[0].resolve({2:result});
  requests[1].resolve({1:result,2:result});
  await nextTurn();
  assert(!second.analyzing);
  assert.deepEqual(patches.map(p => [p.revision,p.done]), [[1,false],[2,true]]);
  await start(3);
  await index.close();
  requests[2].resolve({1:result});
  await nextTurn();
  assert.equal(patches.length,2);
});

test('模板不启动场景解析，收藏和设置只回传本次操作的字段', async t => {
  const store = new Store(await temporary(t));
  const projects = new Projects(store, () => assert.fail('不应解析场景'));
  const theme = {...scene('a'),propertyValues:{rain:false},features:result};
  const { handlers } = installIpc({ipcMain:{handle(){}}, library:{themeById:()=>theme}, store, projects,
    resources:{}, pipeline:{}, workers:{}, previews:{}, state:()=>assert.fail('不应重新构建壁纸库')});
  const template = store.snapshot().templates[0];
  await handlers.get('apply-template')(['a'],template.id);
  assert.equal(store.data.projects.a.showWidgets,template.layout.showWidgets);
  assert.deepEqual(store.data.projects.a.properties,{});
  assert.deepEqual(handlers.get('favorite')('a'),{favorites:['a']});
  assert.deepEqual(Object.keys(handlers.get('settings')({deviceId:'xiaomi-17-pro'})), ['settings']);
});

test('批量入队立即返回，按并发名额读取，使用入队快照，取消等待项不启动解析', async t => {
  const store = new Store(await temporary(t)), seen = [], started = [];
  const device = {id:'device'}, themes = ['a','b','c'].map(id => ({...scene(id),title:id,propertyValues:{}}));
  const gate = Promise.withResolvers();
  const projects = new Projects(store, async theme => {
    started.push(theme.id);
    if (theme.id === 'a') await gate.promise;
    theme.features = result;
    return {hasClock:false};
  });
  store.data.projects.b = model.create({properties:{text:'入队'},hasClock:false});
  const queue = new ConversionQueue(async (input,signal,progress) => {
    const {project} = await projects.prepareExport(input, async ()=>'layers',signal);
    seen.push([project.properties.text,project.textCycle.day]);
    for(let i=0;i<100;i++)progress({progress:i});
    return {};
  });
  let notifications = 0;
  queue.on('change',()=>notifications++);
  const {handlers}=installIpc({ipcMain:{handle(){}}, store, projects, queue, currentDevice:()=>device,
    library:{themeById:id=>themes.find(t=>t.id===id)}, resources:{}, workers:{}, pipeline:{}, previews:{}});
  const items = await handlers.get('enqueue')({ids:['a','b','c']});
  assert.deepEqual(items.map(item=>item.status),['running','waiting','waiting']);
  store.data.projects.b.properties.text = '后来修改';
  queue.cancel(items[2].id);
  gate.resolve();
  await queue.whenIdle();
  assert.deepEqual(started,['a','b']);
  assert.deepEqual(seen,[[undefined,420],['入队',420]]);
  assert(notifications<10);
  assert(queue.items.every(item=>!item.input));
});

test('转换输入只保留渲染所需的属性，保留脚本、文件和引擎资源引用', () => {
  const {workerTheme} = require('../desktop/workers.cjs');
  const theme = { ...scene('1'), title:'云', project:{title:'云'}, features:result, resolvedScene:{objects:[]},
    scriptResult:{errors:[]}, scriptSignature:'abc', properties:[
      {type:'slider',key:'size'}, {type:'file',key:'custom',label:'自选图片'}, {type:'scenetexture',key:'cover'},
    ] };
  const input = workerTheme(theme);
  assert.deepEqual(input.properties,[{type:'file',key:'custom'},{type:'scenetexture',key:'cover'}]);
  for (const key of ['source','engineRoots','resolvedScene','scriptSignature','scriptResult']) assert.equal(input[key],theme[key]);
  assert(!('project' in input) && !('features' in input));
});

test('重新读取成品状态能识别外部移动的导出文件和已清理的回放目录', async t => {
  const {Builds} = require('../desktop/builds.cjs');
  const dir = await temporary(t), store = new Store(dir);
  const file = path.join(dir,'样例.mrc'), folder = path.join(dir,'回放');
  await fs.mkdir(folder);
  await fs.writeFile(file,'');
  await fs.writeFile(path.join(folder,'preview.jpg'),'');
  store.data.builds = [{id:'a', file, folder}];
  const builds = new Builds({store,userData:dir,fileUrl:()=> 'preview'});
  await builds.refresh();
  assert.deepEqual(builds.snapshot(),[{id:'a',file,fileExists:true,folderAvailable:true,preview:'preview'}]);
  await fs.unlink(file);
  await fs.rm(folder,{recursive:true});
  await builds.refresh();
  assert.deepEqual(builds.snapshot(),[{id:'a',file,fileExists:false,folderAvailable:false,preview:''}]);
});
