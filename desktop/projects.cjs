const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { createProjectModel } = require('./project.cjs');

const model = createProjectModel(require(process.versions.electron && !process.defaultApp
  ? path.join(process.resourcesPath,'core','组件.json') : path.join(__dirname,'../core','组件.json')));

function migrateStorage(data) {
  const { drafts, ...saved } = data;
  return { ...saved, version: 2,
    projects: Object.fromEntries(Object.entries(drafts || {}).map(([id,draft])=>[id,{...model.migrate(draft),legacyProperties:true}])),
    templates: (saved.templates || []).map(model.migrateTemplate) };
}

function propertyDifferences(properties, defaults, previous = {}) {
  return Object.fromEntries(Object.entries(properties).filter(([key,value])=>
    !isDeepStrictEqual(value,defaults[key])||
    (Object.hasOwn(previous,key)&&isDeepStrictEqual(value,previous[key]))));
}

class Projects {
  constructor(store, inspect, runWorker) {
    this.store=store;this.inspect=inspect;this.runWorker=runWorker;
  }
  async forTheme(theme, saved=this.store.data.projects[theme.id]) {
    const project=saved?model.normalize({...saved,properties:{...theme.propertyValues,...saved.properties}})
      :model.create({properties:theme.propertyValues,hasClock:(await this.inspect(theme)).hasClock});
    model.syncTextCycle(project,theme.features?.schedule);
    return project;
  }
  async prepareExport({theme,saved,device,outputDirectory}, exportMode, signal) {
    // 排到这张才解析场景。使用入队时保存的作品，后续编辑不应改变本次结果。
    if(saved && theme.type==='scene' && !theme.features)await this.inspect(theme,device);
    signal.throwIfAborted();
    const project=await this.forTheme(theme,saved);
    signal.throwIfAborted();
    await this.ensureClockFont(theme,project);
    const mode=await exportMode(theme,project);
    return {theme,project,device,outputDirectory,mode};
  }
  forStorage(theme, project) {
    const saved=model.normalize(project);
    saved.properties=propertyDifferences(saved.properties,theme.propertyValues,this.store.data.projects[theme.id]?.properties);
    return saved;
  }
  save(theme, project) {
    const data=this.store.data;
    const projects={...data.projects,[theme.id]:this.forStorage(theme,project)};
    this.store.save({...data,projects});
    data.projects=projects;
  }
  fonts(file) { if (file) return this.runWorker({operation:'fonts',folder:path.dirname(file)});
    return this.systemFonts ||= this.runWorker({operation:'fonts'}); }

  async ensureClockFont(theme,project) {
    const rows=project.widgets.filter(widget=>['week','date','time'].includes(widget.key)&&!widget.font);
    if(!project.showWidgets||!rows.length)return project;
    const detail=await this.inspect(theme);
    if(detail.fontIssue||Object.keys(detail.sourceFonts||{}).length)return project;
    const available=await this.fonts();
    const regular=available.filter(f=>!/Bold|Black|Italic|Heavy|粗|斜/i.test(f.label));
    let chosen;
    for(const pattern of [/MiSans/i,/Microsoft YaHei|微软雅黑/i,/Noto Sans CJK|思源黑体/i,/DejaVu Sans$/i]){chosen=regular.find(f=>pattern.test(f.label));if(chosen)break;}
    chosen ||= regular[0]||available[0];
    if(chosen)for(const widget of rows)widget.font=chosen.value;
    return project;
  }

  async saveStyle(name, project, key, plate, resolveFont) {
    const id = randomUUID(), folder = path.join(path.dirname(this.store.file),'样式字体');
    await fs.mkdir(folder,{recursive:true});
    const font = path.join(folder,id+'.ttf');
    const widget = model.normalize(project).widgets.find(item=>item.key===key);
    const {face,color} = await resolveFont(font);
    const art = { ...widget.art, face:face.index, weight:face.range ? face.weight : null, plate };
    const clockColors = widget.clockDesign && Object.fromEntries(
      ['hour','minute','second'].map(part=>[part,widget.clockDesign[part].color]));
    return this.store.update(data=>data.styles.push({id,name:name.trim()||'我的样式',font,color,art,
      ...(clockColors ? {clockColors} : {})}));
  }

  deleteStyle(id) {
    return this.store.update(data=>{ data.styles=data.styles.filter(style=>style.id!==id); });
  }

  saveTemplate(name, project) {
    return this.store.update(data=>data.templates.push({id:randomUUID(),name:templateName(name),
      layout:model.templateLayout(project),createdAt:Date.now()}));
  }
  renameTemplate(id, name) {
    return this.store.update(data=>{
      const template=data.templates.find(item=>item.id===id);
      if(template)template.name=templateName(name);
    });
  }
  deleteTemplate(id) {
    return this.store.update(data=>{data.templates=data.templates.filter(item=>item.id!==id);});
  }
  async applyTemplate(themes, id) {
    const template=this.store.snapshot().templates.find(item=>item.id===id);
    if(!template)throw new Error('排版模板不存在。');
    // 模板会直接指定是否显示组件，不需要逐张解析原始时钟和字体。
    const projects={...this.store.data.projects};
    for(const theme of themes){
      const saved=projects[theme.id];
      const current=saved ? await this.forTheme(theme,saved) : model.create({properties:theme.propertyValues});
      const project=model.applyTemplate(current,template);
      model.syncTextCycle(project,theme.features?.schedule);
      projects[theme.id]=this.forStorage(theme,project);
    }
    this.store.save({...this.store.data,projects});
    this.store.data.projects=projects;
  }
}
function templateName(name) { return String(name).trim().slice(0,40)||'新排版'; }
module.exports = { Projects, model, migrateStorage, propertyDifferences };
