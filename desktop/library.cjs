const path = require('node:path');
const fs = require('node:fs/promises');
const { watch } = require('node:fs');
const { createHash } = require('node:crypto');
const { readJson, discoverFolders } = require('./discovery.cjs');
const { mapLimit } = require('./concurrency.cjs');
const { createFeatureIndex } = require('./features.cjs');
const { propertyDifferences } = require('./projects.cjs');

const MISSING_PRESET = '需要先在 Steam 订阅原壁纸';
const WINDOWS_ONLY = '应用壁纸只能在 Windows 上录制';
const FULL_TYPES = new Set(['scene', 'web', 'application']);

function plainText(value) {
  return String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/[\u200b-\u200f\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
}

function normalizeProperties(project) {
  const dict = project.general?.properties || {};
  const labels = { ui_browse_properties_scheme_color: '壁纸颜色',
    ui_browse_properties_schemecolor: '壁纸颜色', ui_browse_properties_volume: '音量',
    ui_browse_properties_playbackspeed: '播放速度' };
  return Object.entries(dict).filter(([,v]) => v && typeof v === 'object').map(([key,v]) => {
    const type = String(v.type || ('value' in v ? 'textinput' : 'text')).toLowerCase();
    return { ...v, key, type, label: labels[v.text] || plainText(v.text) || key,
      options: Array.isArray(v.options) ? v.options.map(o => ({ ...o, label: plainText(o.label) })) : undefined };
  }).sort((a,b) => (a.order ?? a.index ?? 999) - (b.order ?? b.index ?? 999));
}

const normalizePath = value => value.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '').toLowerCase();

// 每份配置只遍历一次。保留跨用户、跨库的原始覆盖顺序。
function indexSettings(configs) {
  const paths = new Map(), workshops = new Map();
  function add(map, key, item) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  let order = 0;
  for (const config of configs) for (const user of Object.values(config)) {
    for (const [location, saved] of Object.entries(user.wproperties || {})) {
      const normalized = normalizePath(location);
      const item = { saved, order: order++ };
      add(paths, normalized, item);
      const id = normalized.match(/\/431960\/(\d+)(?:\/|$)/)?.[1];
      if (id) add(workshops, id, item);
    }
  }
  return { paths, workshops };
}

function wallpaperValues(index, folder, properties, workshop) {
  if (!properties.length) return {};
  const values = Object.fromEntries(properties.filter(p => 'value' in p).map(p => [p.key, p.value]));
  const local = index.paths.get(normalizePath(folder)) || [];
  const matches = workshop ? [...new Set([...local, ...(index.workshops.get(workshop) || [])])].sort((a,b) => a.order-b.order) : local;
  if (!matches.length) return values;
  const keys = new Set(properties.map(p => p.key));
  for (const { saved } of matches) {
    const table = Object.keys(saved).some(key => /^Monitor/i.test(key)) ? saved.Monitor0 ?? Object.values(saved)[0] : saved;
    for (const [key, value] of Object.entries(table)) if (keys.has(key))
      values[key] = value && typeof value === 'object' && 'value' in value ? value.value : value;
  }
  return values;
}

const stamp = stat => [stat.mtimeMs, stat.ctimeMs, stat.size].join(':');

async function readTheme(folder, workshopId, engineRoots, previous, cache) {
  const file = path.join(folder, 'project.json');
  const stat = await fs.stat(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) return null;
  const modified = stat.mtimeMs, projectStamp = stamp(stat);
  let entryData = previous.get(file);
  if (entryData?.stamp !== projectStamp) {
    const project = await readJson(file);
    if (!project) return null;
    entryData = { stamp: projectStamp, project, properties: normalizeProperties(project) };
  }
  cache.set(file, entryData);
  const { project, properties } = entryData;
  const real = await fs.realpath(folder);
  const pathId=createHash('sha256').update(real).digest('hex').slice(0,20);
  const name=path.basename(folder);
  const base=project.dependency&&!project.type&&!project.file?String(project.dependency):'';
  let preview=project.preview?path.resolve(real,project.preview):'';
  if(base&&preview&&!await fs.access(preview).then(()=>true,()=>false))preview='';
  if(!preview)for(const ext of ['jpg','png','gif','webp']){
    try{await fs.access(path.join(real,`preview.${ext}`));preview=path.join(real,`preview.${ext}`);break;}catch{}
  }
  const common={id:workshopId||pathId,pathId,workshopId,name,title:plainText(project.title)||name,
    ownFolder:real,folder:real,preview,modified,projectStamp,author:plainText(project.author),engineRoots,project};
  if(base)return {...common,preset:{base,baseTitle:'',missing:true}};

  // 早期官方工程没有 type 字段，按入口文件判断类型。
  const extension=path.extname(String(project.file||'')).toLowerCase();
  const inferred=['.html','.htm'].includes(extension)?'web':extension==='.exe'?'application'
    : ['.mp4','.webm','.mkv','.mov','.avi','.m4v','.wmv','.ogv'].includes(extension)?'video':'scene';
  const type=String(project.type||inferred).toLowerCase();
  const entry=project.file||'scene.pkg';
  const entries=type==='scene'&&entry!=='scene.pkg'?['scene.pkg',entry]:[entry];
  const theme={...common,type,properties};
  for(const file of entries){
    const source=path.resolve(real,file);
    const stat=await fs.stat(source,{throwIfNoEntry:false});
    if(stat?.isFile())return {...theme,source,sourceStamp:stamp(stat)};
  }
  return {...theme,source:path.resolve(real,entry),missingFile:{entries,workshopId:workshopId||String(project.workshopid||'')}};
}

async function discover(extraRoots = [], previous = new Map(), cache = new Map()) {
  const {folders,roots,configs,engineRoots}=await discoverFolders(extraRoots);
  const index=indexSettings(configs);
  const byPath=new Map();
  const found = await mapLimit([...folders], 8, ([folder,id]) => readTheme(folder,id,engineRoots,previous,cache));
  for(const theme of found){
    if(theme&&(!byPath.has(theme.ownFolder)||theme.workshopId))byPath.set(theme.ownFolder,theme);
  }
  const originals=new Map();
  for(const theme of byPath.values())if(!theme.preset&&!originals.has(theme.name))originals.set(theme.name,theme);
  const themes=[...byPath.values()].map(theme=>{
    if(theme.preset){
      const original=originals.get(theme.preset.base);
      if(!original)return {...theme,type:'',available:false,reason:MISSING_PRESET,properties:[],propertyValues:{}};
      const settings=theme.project.preset||{};
      theme={...theme,type:original.type,source:original.source,folder:original.folder,project:original.project,missingFile:original.missingFile,
        projectStamp:original.projectStamp,sourceStamp:original.sourceStamp,
        preview:theme.preview||original.preview,preset:{...theme.preset,baseTitle:original.title,missing:false},
        properties:original.properties.map(property=>Object.hasOwn(settings,property.key)?{...property,value:settings[property.key]}:property)};
    }
    const propertyValues=wallpaperValues(index,theme.ownFolder,theme.properties,theme.workshopId);
    const reason=theme.missingFile?'缺少文件：'+theme.missingFile.entries.join(' 或 '):
      theme.type==='application'&&process.platform!=='win32'?WINDOWS_ONLY:'';
    return {...theme,propertyValues,available:!reason,...(reason?{reason}:{})};
  });
  themes.sort((a,b)=>b.modified-a.modified||a.title.localeCompare(b.title,'zh-CN'));
  return {themes,roots,engineRoots};
}

function migrateThemeIds(data, themes) {
  let changed=false;
  const favorites=new Map(data.favorites.map((id,index)=>[id,index]));
  const builds=new Map();
  for(const record of data.builds){
    if(!builds.has(record.themeId))builds.set(record.themeId,[]);
    builds.get(record.themeId).push(record);
  }
  for(const {id,pathId} of themes){
    if(id===pathId)continue;
    const favorite=favorites.get(pathId);
    if(favorite!==undefined&&!favorites.has(id)){
      data.favorites[favorite]=id;favorites.delete(pathId);favorites.set(id,favorite);changed=true;
    }
    if(Object.hasOwn(data.projects,pathId)&&!Object.hasOwn(data.projects,id)){
      data.projects[id]=data.projects[pathId];delete data.projects[pathId];changed=true;
    }
    if(!builds.has(pathId))continue;
    const current=builds.get(id)||[], devices=new Set(current.map(record=>record.deviceId));
    for(const record of builds.get(pathId)){
      if(devices.has(record.deviceId))continue;
      record.themeId=id;devices.add(record.deviceId);current.push(record);changed=true;
    }
    builds.set(id,current);
  }
  return changed;
}

function fullAvailable(theme) { return theme.available&&FULL_TYPES.has(theme.type); }

function createLibrary({store,resources,runWorker,onScan,onChange,onFeatures=()=>{}}) {
  const {fileUrl,liveRoot}=resources;
  const watchers=new Map();
  const features=runWorker && createFeatureIndex({directory:path.dirname(store.file),runWorker,onFeatures});
  let current={themes:[],roots:[],revision:0,analyzing:false}, byId=new Map(), projects=new Map();
  let scanned=false,closed=false,timer,scanning=Promise.resolve(),queued;

  function publicTheme(theme) {
    const {id,title,type,preview,author,workshopId,modified,available,reason,missingFile,preset,properties}=theme;
    return {id,title,type,preview:fileUrl(preview),author,workshopId,modified,available,features:theme.features,
      ...(reason?{reason}:{}),...(missingFile?{missingFile}:{}),...(preset?{preset}:{}),propertyCount:properties.filter(item=>!['text','group'].includes(item.type)).length};
  }
  function liveTheme(theme) {
    const project=theme.project;
    return {key:theme.id+':'+theme.modified,type:theme.type,base:liveRoot(theme.folder),engine:liveRoot(theme.engineRoots[0]),
      file:project.file||path.basename(theme.source),pkg:path.basename(theme.source).toLowerCase()==='scene.pkg',project};
  }
  function themeById(id) {
    const theme=byId.get(id);
    if(!theme)throw new Error('壁纸已移走，请刷新壁纸库。');
    return theme;
  }

  function scheduleScan() {
    if(closed)return;
    clearTimeout(timer);
    timer=setTimeout(()=>{void scan().then(()=>{if(!closed)onChange();},console.error);},1500);
  }
  function watchRoots(roots) {
    for(const [root,watcher] of watchers)if(!roots.includes(root)){watcher.close();watchers.delete(root);}
    for(const root of roots)if(!watchers.has(root)){
      try{
        const watcher=watch(root,{recursive:false},scheduleScan);
        watcher.on('error',()=>{watcher.close();watchers.delete(root);scheduleScan();});
        watchers.set(root,watcher);
      }catch(error){if(error.code!=='ENOENT')console.error(error);}
    }
  }

  function scan(force=false) {
    if(queued){ queued.force ||= force; return queued.task; }
    const request=queued={force};
    const task=request.task=scanning.then(async()=>{
      queued=undefined;
      if(closed)return;
      const cache=new Map();
      const [result]=await Promise.all([discover(store.data.settings.roots,projects,cache),features?.ready]);
      if(closed)return;
      let changed=migrateThemeIds(store.data,result.themes);
      const unique=new Map();
      for(const theme of result.themes)if(!unique.has(theme.id))unique.set(theme.id,theme);
      // v1 草稿存的是整张属性表，只在迁移后的首次有效扫描整理差异。
      for(const theme of unique.values()){
        const saved=store.data.projects[theme.id];
        if(!saved?.legacyProperties||theme.preset?.missing)continue;
        const {legacyProperties,...project}=saved;
        store.data.projects[theme.id]={...project,properties:propertyDifferences(project.properties,theme.propertyValues)};
        changed=true;
      }
      if(changed)store.save();
      projects=cache;byId=unique;
      current={roots:result.roots,themes:[...unique.values()],revision:current.revision+1,analyzing:false};
      features?.start(current,request.force);
      scanned=true;
      onScan();
      watchRoots(current.roots);
    });
    scanning=task.catch(()=>{});
    return task;
  }

  function close() {
    closed=true;clearTimeout(timer);
    for(const watcher of watchers.values())watcher.close();
    watchers.clear();
    return features?.close();
  }
  return {themeById,publicTheme,liveTheme,scan,close,get current(){return current;},get scanned(){return scanned;}};
}

module.exports = { createLibrary, discover, fullAvailable };
