const path = require('node:path');
const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const { mapLimit } = require('./concurrency.cjs');
const { randomUUID } = require('node:crypto');

const BUILD_LIMIT = 2e9;
const fileKey = file => process.platform==='win32' ? path.resolve(file).toLowerCase() : path.resolve(file);
const safeName = value => value.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_');
const sameSlot = (record, themeId, deviceId) => record.themeId===themeId&&record.deviceId===deviceId;

async function folderSize(folder) {
  const entries=await fs.readdir(folder,{recursive:true,withFileTypes:true});
  let size=0;
  for(const entry of entries)if(entry.isFile())size+=(await fs.stat(path.join(entry.parentPath,entry.name))).size;
  return size;
}

class Builds {
  constructor({store,userData,fileUrl,notify}) {
    this.store=store;this.root=path.join(userData,'builds');this.fileUrl=fileUrl;this.notify=notify;
    this.pending=new Map();this.writing=Promise.resolve();
    this.sizes=new WeakMap();this.files=new WeakMap();
  }

  prepare({theme,device,outputDirectory}) {
    const stem=safeName(theme.title+' · '+device.name);
    const primary=path.resolve(outputDirectory,stem+'.mrc');
    const suffix=path.resolve(outputDirectory,stem+' · '+(theme.workshopId||theme.id.slice(0,6)));
    const records=[...this.store.data.builds,...this.pending.values()];
    const previous=this.store.data.builds.find(record=>sameSlot(record,theme.id,device.id)&&
      record.title===theme.title&&fileKey(path.dirname(record.file))===fileKey(outputDirectory));
    const occupied=file=>records.some(record=>record!==previous&&fileKey(record.file)===fileKey(file))||
      (existsSync(file)&&(!previous||fileKey(previous.file)!==fileKey(file)));
    let outputFile=previous?.file||primary;
    for(let number=1;occupied(outputFile);number++)
      outputFile=suffix+(number===1?'':' · '+number)+'.mrc';
    const id=randomUUID();
    this.pending.set(id,{themeId:theme.id,deviceId:device.id,file:outputFile});
    return {id,outputFile,buildDirectory:path.join(this.root,id)};
  }

  async run(input, signal, progress, convert) {
    const {id,...paths}=this.prepare(input);
    try {
      const result=await convert({...input,...paths},signal,progress);
      const {theme,device,mode,project}=input;
      await this.commit({id,themeId:theme.id,title:theme.title,deviceId:device.id,mode,
        quality:project.export.quality,timeVariation:project.export.timeVariation,createdAt:Date.now(),
        file:result.path,folder:result.folder,size:result.size,notes:result.notes});
      return {buildId:id,size:result.size};
    } finally { this.pending.delete(id); }
  }

  write(callback) {
    const task=this.writing.then(callback);
    this.writing=task.catch(()=>{});
    return task;
  }

  commit(record) {
    return this.write(async()=>{
      const data=this.store.data;
      const previous=data.builds.filter(item=>sameSlot(item,record.themeId,record.deviceId));
      data.builds=[record,...data.builds.filter(item=>!previous.includes(item))];
      this.store.save();
      for(const item of previous)await fs.rm(item.folder,{recursive:true,force:true});
      await this.prune();
      await this.readFiles();
      this.changed();
    });
  }

  async prune() {
    // 每次导出创建一个新目录。已发布的内容不再修改，命中时无需重新遍历所有图层文件。
    const folders=await mapLimit(this.store.data.builds, 6, async record=>{
      const {folder}=record;
      const stat=await fs.stat(folder,{throwIfNoEntry:false});
      if(!stat)return null;
      const cached=this.sizes.get(record);
      const size=cached?.time===stat.mtimeMs ? cached.size : await folderSize(folder);
      const entry={folder,time:stat.mtimeMs,size};
      this.sizes.set(record,entry);
      return entry;
    });
    const entries=folders.filter(Boolean);
    let total=entries.reduce((sum,entry)=>sum+entry.size,0);
    for(const entry of entries.sort((a,b)=>a.time-b.time)){
      if(total<=BUILD_LIMIT)break;
      await fs.rm(entry.folder,{recursive:true,force:true});
      total-=entry.size;
    }
  }

  // 文件状态通过有界的异步读取更新。主窗口取状态时不再逐个同步访问导出盘。
  async readFiles() {
    const exists=file=>fs.access(file).then(()=>true,()=>false);
    await mapLimit(this.store.data.builds, 6, async record=>{
      const preview=path.join(record.folder,'preview.jpg');
      const [hasPreview,fileExists,folderAvailable]=await Promise.all([
        exists(preview),exists(record.file),exists(record.folder)
      ]);
      this.files.set(record,{preview:hasPreview?this.fileUrl(preview):'',fileExists,folderAvailable});
    });
  }

  refresh() { return this.write(()=>this.readFiles()); }

  snapshot() {
    return this.store.data.builds.map(item=>{
      const {folder,...record}=item;
      return {...record,...this.files.get(item)};
    });
  }

  changed() { const builds=this.snapshot();this.notify(builds);return builds; }

  byId(id) {
    const record=this.store.data.builds.find(item=>item.id===id);
    if(!record)throw new Error('成品记录已移除。');
    return record;
  }

  report(id) {
    return this.write(async()=>{
      const {folder}=this.byId(id);
      if(!existsSync(folder))throw new Error('成品目录已清理，可重新导出壁纸。');
      const raw=JSON.parse(await fs.readFile(path.join(folder,'转换报告.json'),'utf8'));
      await fs.utimes(folder,new Date(),new Date());
      return {notes:raw['未迁移及注意事项'],restored:raw['恢复效果'],layers:raw['图层数量'],raw};
    });
  }

  preview(id) {
    return this.write(async()=>{
      const {folder}=this.byId(id),file=path.join(folder,'交互预览.html');
      if(!existsSync(file))return '';
      await fs.utimes(folder,new Date(),new Date());
      return this.fileUrl(file);
    });
  }

  remove(id) {
    return this.write(async()=>{
      const record=this.byId(id);
      await fs.rm(record.folder,{recursive:true,force:true});
      this.store.update(data=>{data.builds=data.builds.filter(item=>item!==record);});
      return this.changed();
    });
  }
}

module.exports = { Builds };
