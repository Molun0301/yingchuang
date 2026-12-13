const test = require('node:test');
const assert = require('node:assert/strict');
const { model } = require('../desktop/projects.cjs');

test('旧作品补齐美术参数，新设置跨序列化与排版模板保留', () => {
  const project = model.migrate({ version: 2, widgets: [{ key: 'time', y: .8 }] });
  assert.equal(project.version, 3);
  const time = project.widgets[0];
  time.art.weight = 625;
  time.clockDesign.minute.scale = .75;
  time.graphic.mode = 'analog';
  project.grade.preset = 'film';
  project.plateGroups.push({ id: 'p', members: ['time'], plate: { ...time.art.plate, enabled: true } });
  project.decorations.push({ id: 'd', kind: 'circle', x: .45, y: .6 });
  const saved = model.normalize(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(saved, project);
  const template = { layout: model.templateLayout(project) };
  template.layout.widgets[0].x = .2;
  const applied = model.applyTemplate(saved, template);
  assert.equal(applied.widgets[0].x, .2);
  assert.deepEqual(applied.widgets[0].art, time.art);
  assert.deepEqual(applied.plateGroups, project.plateGroups);
  assert.deepEqual(applied.grade, project.grade);
  assert.deepEqual(applied.decorations, project.decorations);
});

test('旧作品保持自动周期与循环播放，视频轻触动作和手动周期独立保存', () => {
  const original = model.normalize({ export: { loop: false } });
  assert.equal(original.export.layerPeriod, 0);
  assert.equal(original.export.videoLoop, true);
  assert.equal(original.export.videoTap, 'none');
  const saved = model.normalize({ export: { videoTap:'pause', videoLoop:false, layerPeriod:1.35 } });
  assert.deepEqual(model.normalize(JSON.parse(JSON.stringify(saved))), saved);
  assert.equal(saved.export.videoTap, 'pause');
  assert.equal(saved.export.videoLoop, false);
  assert.equal(saved.export.layerPeriod, 1.35);
  assert.equal(model.exportSettings({layerPeriod:50}).layerPeriod, 12);
  assert.equal(model.exportSettings({layerPeriod:'bad'}).layerPeriod, 0);
  assert.equal(model.exportSettings({videoTap:'bad'}).videoTap, 'none');
});

test('倾斜预览只移动透视窗口，保持覆盖图对齐并恢复画布', () => {
  const {paintDecorations} = require('../core/组件绘制.cjs');
  const image = {}, images = new Map([['cover',image]]);
  for (const tilt of [-1,0,1]) {
    const rects = [], calls = [];
    const ctx = {save(){}, beginPath(){}, rect(...args){ rects.push(args); },
      clip(){ calls.push('clip'); }, drawImage(...args){ calls.push(args); }, restore(){ calls.push('restore'); }};
    paintDecorations(ctx, images, [{asset:'cover',opacity:1,band:.3}], 800, 480, 1, tilt);
    const left = (1+tilt)*280;
    assert.deepEqual(rects, [[0,0,left,480],[left+240,0,560-left,480]]);
    assert.deepEqual(calls, ['clip',[image,0,0,800,480],'restore']);
  }
});

test('跟手透视只在按住时绘制，裁剪跟随两轴且隐藏图保持场景位置', () => {
  const {paintDecorations} = require('../core/组件绘制.cjs');
  const images = new Map([['hidden',{}]]);
  const item = {asset:'hidden',opacity:1,touch:true,band:.25,placement:{x:400,y:240,w:800,h:480,motion:1,rotation:0}};
  const rects = [], centers = [];
  const ctx = {save(){},restore(){},beginPath(){},clip(){},rotate(){},drawImage(){},
    rect(...v){rects.push(v);},translate(...v){centers.push(v);}};
  for (const point of [null,{x:.5,y:.5},{x:.99,y:0},null]) {
    paintDecorations(ctx,images,[item],800,480,1,0,point,{left:0,top:0,scale:1,dx:5,dy:-6});
  }
  assert.deepEqual(rects,[[300,140,200,200],[600,0,200,200]]);
  assert.deepEqual(centers,[[405,234],[405,234]]);
});
