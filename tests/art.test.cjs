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
