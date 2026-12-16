const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const devices = require('./devices.json');
const { fullAvailable } = require('./library.cjs');

function validCamera(device, camera) {
  if (!Array.isArray(camera?.ys) || camera.ys.length !== 2) return false;
  const {x, ys:[top,bottom], r} = camera;
  return [x,top,bottom,r].every(Number.isFinite) && r >= 80 && x >= r && x+r <= Math.round(device.width*device.safeLeft)
    && top >= r && bottom+r <= device.height && bottom-top >= 2*r;
}

function deviceById(id, settings) {
  const device=devices.find(item=>item.id===id)||devices[devices.length-1];
  const camera=settings?.cameras?.[device.id];
  return validCamera(device,camera) ? {...device,camera} : device;
}

const configuredDevices=settings=>devices.map(device=>deviceById(device.id,settings));

function createState({app,store,library,queue,builds}) {
  return ()=>({ ...store.snapshot(), themes:library.current.themes.map(library.publicTheme), roots:library.current.roots,
    revision:library.current.revision,analyzing:library.current.analyzing,
    devices:configuredDevices(store.data.settings), queue:queue.snapshot(), builds:builds.snapshot(), platform:process.platform, version:app.getVersion() });
}

function cleanAppearance(input) {
  return { material:input.material==='frosted'?'frosted':'liquid', scheme:['light','dark'].includes(input.scheme)?input.scheme:'system',
    ambient:input.ambient!==false, density:input.density==='compact'?'compact':'comfortable' };
}

function installIpc({ipcMain,getWindow,dialog,shell,store,library,projects,resources,workers,pipeline,previews,builds,queue,state,currentDevice}) {
  const handlers=new Map();
  const {themeById,publicTheme,liveTheme}=library;
  const {runWorker}=workers;
  const {fileUrl,rendererUrl}=resources;
  const {inspect,livePatch}=pipeline;

  function handle(name,callback) {
    handlers.set(name,callback);
    ipcMain.handle(name,async(event,...args)=>{
      const window=getWindow();
      if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame)throw new Error('请求来源无效。');
      const result=await callback(...args);
      if(process.env.YINGCHUANG_DIAGNOSTICS&&name==='bootstrap')console.log('桌面界面已连接：'+result.themes.length+' 张壁纸');
      return result;
    });
  }

  async function scan(force=false) {
    await Promise.all([library.scan(force),builds.refresh()]);
    return state();
  }

  handle('bootstrap',()=>library.scanned?state():scan());
  handle('refresh',()=>scan(true));
  handle('detail',async id=>{
    const theme=themeById(id);
    if(theme.preset?.missing||theme.missingFile)throw new Error(theme.reason);
    const {scriptInput,detectedFeatures,...detail}=await inspect(theme);
    return {theme:publicTheme(theme),properties:theme.properties,detail,project:await projects.forTheme(theme),
      live:{theme:liveTheme(theme),renderer:rendererUrl(),available:fullAvailable(theme),sceneSize:theme.type==='scene'&&detail.sourceSize||[1920,1080]}};
  });
  handle('fonts',file=>projects.fonts(file));
  handle('capture-preview',async rect=>(await getWindow().webContents.capturePage(rect)).toDataURL());
  handle('save-project',(id,project)=>projects.save(themeById(id),project));
  handle('live-patch',(id,project)=>livePatch(themeById(id),project,currentDevice()));
  handle('preview',(id,project,requestId)=>previews.preview(themeById(id),project,requestId));
  handle('preview-motion',previews.motion);
  handle('cancel-preview',previews.cancel);
  handle('clock',(id,project)=>previews.clock(themeById(id),project));
  handle('layer-thumbnails',async id=>{
    const theme=themeById(id);
    const {thumbnails}=await runWorker({operation:'layer-thumbnails',theme,project:await projects.forTheme(theme)});
    return Object.fromEntries(Object.entries(thumbnails).map(([layer,file])=>[layer,fileUrl(file)]));
  });
  handle('favorite',id=>{
    themeById(id);
    const {favorites}=store.data;
    const next=favorites.includes(id)?favorites.filter(item=>item!==id):[...favorites,id];
    store.save({...store.data,favorites:next});
    store.data.favorites=next;
    return {favorites:next};
  });
  handle('save-style',async (id,name,project,key,plate)=>{
    const theme=await pipeline.withScripts(themeById(id),project);
    return projects.saveStyle(name,project,key,plate,outputFont=>runWorker({
      operation:'save-style-font',theme, project:{...project,showWidgets:true}, widgetKey:key,outputFont,device:currentDevice()
    }));
  });
  handle('delete-style',id=>projects.deleteStyle(id));
  handle('save-template',(name,project)=>projects.saveTemplate(name,project));
  handle('rename-template',(id,name)=>projects.renameTemplate(id,name));
  handle('delete-template',id=>projects.deleteTemplate(id));
  handle('apply-template',(ids,id)=>projects.applyTemplate(ids.map(themeById),id));
  handle('settings',input=>{
    store.update(data=>{
      if(typeof input.deviceId==='string')data.settings.deviceId=deviceById(input.deviceId).id;
      if(typeof input.outputDirectory==='string')data.settings.outputDirectory=input.outputDirectory;
      if(input.appearance&&typeof input.appearance==='object')data.settings.appearance=cleanAppearance(input.appearance);
      if(input.cameras && typeof input.cameras==='object'){
        const cameras={};
        for(const device of devices){
          const camera=input.cameras[device.id];
          if(!validCamera(device,camera))continue;
          cameras[device.id]={x:camera.x,ys:[...camera.ys],r:camera.r};
        }
        data.settings.cameras=cameras;
      }
      if(input.timeVariationNotice===true)data.settings.timeVariationNotice=true;
    });
    return {settings:store.data.settings,...(input.cameras?{devices:configuredDevices(store.data.settings)}:{})};
  });
  handle('choose-directory',async purpose=>{
    const selection=await dialog.showOpenDialog(getWindow(),{title:purpose==='output'?'选择导出位置':'添加壁纸目录',properties:['openDirectory','createDirectory']});
    if(selection.canceled)return null;
    const folder=selection.filePaths[0];
    store.update(data=>{
      if(purpose==='output')data.settings.outputDirectory=folder;
      else if(!data.settings.roots.includes(folder))data.settings.roots.push(folder);
    });
    return purpose==='output'?{settings:store.data.settings}:scan();
  });
  handle('remove-directory',folder=>{store.update(data=>{data.settings.roots=data.settings.roots.filter(item=>item!==folder);});return scan();});
  handle('import-decoration',async()=>{
    const selection=await dialog.showOpenDialog(getWindow(),{title:'导入图片',properties:['openFile'],filters:[{name:'图片',extensions:['png','jpg','jpeg','webp']}]});
    if (selection.canceled) return null;
    const directory=path.join(path.dirname(store.file),'装饰素材');
    await fs.mkdir(directory,{recursive:true});
    const ext=path.extname(selection.filePaths[0]).toLowerCase();
    if(!['.png','.jpg','.jpeg','.webp'].includes(ext))throw new Error('请选择 PNG、JPEG 或 WebP 图片');
    const file=path.join(directory,randomUUID()+ext);
    await fs.copyFile(selection.filePaths[0],file);
    return file;
  });
  handle('choose-file',async kind=>{
    const selection=await dialog.showOpenDialog(getWindow(),{title:kind==='font'?'选择字体':kind==='directory'?'选择目录':'选择文件',properties:[kind==='directory'?'openDirectory':'openFile'],
      filters:kind==='font'?[{name:'字体',extensions:['ttf','otf','ttc']}]:kind==='audio-preview'?[{name:'音频',extensions:['mp3','wav','ogg','m4a','flac','aac']}]:[{name:'所有文件',extensions:['*']}]});
    if(selection.canceled)return null;
    return kind==='audio-preview'?fileUrl(selection.filePaths[0]):selection.filePaths[0];
  });
  handle('enqueue',({ids})=>{
    const device=currentDevice(),{outputDirectory}=store.data.settings,inputs=[];
    for(const id of new Set(ids)){
      const theme=themeById(id);
      if(!theme.available)throw new Error(theme.reason);
      inputs.push({theme,saved:store.data.projects[id] ?? null,device,outputDirectory});
    }
    return queue.add(inputs);
  });
  handle('cancel-queue',id=>{queue.cancel(id);return queue.snapshot();});
  handle('clear-queue',()=>{queue.clear();return queue.snapshot();});
  handle('show-build',id=>shell.showItemInFolder(builds.byId(id).file));
  handle('open-output',async()=>{
    const folder=store.data.settings.outputDirectory;
    await fs.mkdir(folder,{recursive:true});await shell.openPath(folder);
  });
  handle('build-report',id=>builds.report(id));
  handle('build-preview',id=>builds.preview(id));
  handle('remove-build',id=>builds.remove(id));
  handle('open-theme',async id=>{await shell.openPath(themeById(id).ownFolder);});
  handle('open-workshop',id=>shell.openExternal(id?'steam://url/CommunityFilePage/'+id:'https://steamcommunity.com/app/431960/workshop/'));
  handle('window-control',action=>{
    const window=getWindow();
    if(action==='minimize')window.minimize();
    if(action==='maximize')window.isMaximized()?window.unmaximize():window.maximize();
    if(action==='close')window.close();
  });
  return {handlers,handle};
}

module.exports = { createState, installIpc, deviceById };
