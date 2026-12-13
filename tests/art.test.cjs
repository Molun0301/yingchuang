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

function maskFixture() {
  const calls = [], centers = [], images = new Map([['picture','image'],['shape','mask']]);
  const surface = {clearRect(){},save(){},restore(){},rotate(){},translate(...args){centers.push(args);},
    drawImage(name,...args){if(name==='mask')calls.push([this.globalCompositeOperation,...args]);}};
  const buffer = {getContext:()=>surface};
  const ctx = {canvas:{ownerDocument:{createElement:()=>buffer}},save(){},restore(){},drawImage(){}};
  const item = {asset:'picture',mask:'shape',opacity:1,band:.25};
  return {ctx,images,calls,centers,item};
}

test('倾斜移动圆形蒙版并挖空封面，覆盖图保持对齐', () => {
  const {paintDecorations} = require('../core/组件绘制.cjs');
  const {ctx,images,calls,item} = maskFixture();
  for(const tilt of [-1,0,1]) paintDecorations(ctx,images,[item],800,480,1,tilt);
  assert.deepEqual(calls,[0,300,600].map(x=>['destination-out',x,140,200,200]));
});

test('跟手透视仅在按住时显示，圆心贴边时不偏移，场景位置保持不变', () => {
  const {paintDecorations} = require('../core/组件绘制.cjs');
  const {ctx,images,calls,centers,item} = maskFixture();
  item.touch = true;
  item.placement = {x:400,y:240,w:800,h:480,motion:1,rotation:0};
  for (const point of [null,{x:.5,y:.5},{x:.99,y:0},null]) {
    paintDecorations(ctx,images,[item],800,480,1,0,point,{left:0,top:0,scale:1,dx:5,dy:-6});
  }
  assert.deepEqual(calls,[['destination-in',300,140,200,200],['destination-in',692,-100,200,200]]);
  assert.deepEqual(centers,[[405,234],[405,234]]);
});

test('昼夜配色可与壁纸联动、独立覆盖和跨午夜切换',()=>{
  const {isDay,paintRow}=require('../core/组件绘制.cjs');
  const p=model.create({properties:{daytime:'9',nighttime:'20:15'}});
  assert.equal(p.textCycle.enabled,false);
  const sig=model.glyphSignature(p);
  p.textCycle.enabled=true;
  const schedule={day:420,night:1140,keys:{day:'daytime',night:'nighttime'}};
  model.syncTextCycle(p,schedule);
  assert.equal(p.textCycle.day,540);
  assert.equal(p.textCycle.night,1215);
  assert.notEqual(model.glyphSignature(p),sig);
  assert.deepEqual(model.normalize(JSON.parse(JSON.stringify(p))).textCycle,p.textCycle);
  for(const [minute,expected] of [[539,false],[540,true],[1214,true],[1215,false]])assert.equal(isDay(p.textCycle,minute),expected);
  Object.assign(p.textCycle,{linked:false,day:1200,night:340});
  model.syncTextCycle(p,schedule);
  assert.equal(isDay(p.textCycle,15),true);
  assert.equal(isDay(p.textCycle,340),false);
  const files=[], images=new Map([['assets/n.png','white'],['assets/day_n.png','black']]);
  for(const day of [true,false])paintRow({drawImage:image=>files.push(image)},images,{h:10},{parts:[{file:'assets/n.png',w:10,x:0}]},20,20,1,day);
  assert.deepEqual(files,['black','white']);
});
