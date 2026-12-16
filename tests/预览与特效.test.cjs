const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const {Store}=require('../desktop/store.cjs');
const {model}=require('../desktop/projects.cjs');
const {deviceById,installIpc}=require('../desktop/ipc.cjs');

test('镜头校准按机型保存，忽略越界数据，重置后恢复原始尺寸',async t=>{
  const folder=await fs.mkdtemp(path.join(__dirname,'camera-'));
  t.after(()=>fs.rm(folder,{force:true,recursive:true}));
  const store=new Store(folder);
  const {handlers}=installIpc({ipcMain:{handle(){}},store,library:{},resources:{},workers:{},pipeline:{},previews:{}});
  const id='xiaomi-17-pro',other='xiaomi-18-pro',original=deviceById(id).camera;
  const camera={x:147,ys:[144,426],r:132};
  const result=handlers.get('settings')({cameras:{[id]:camera,[other]:{...camera,r:190}}});
  assert.deepEqual(result.devices.find(d=>d.id===id).camera,camera);
  assert.deepEqual(deviceById(id,new Store(folder).data.settings).camera,camera);
  assert.deepEqual(deviceById(other,result.settings).camera,deviceById(other).camera);
  for(const device of result.devices)assert.equal(Math.round(device.safeLeft*device.width),296);
  assert.deepEqual(deviceById(id,handlers.get('settings')({cameras:{}}).settings).camera,original);
});

test('旧作品默认关闭息屏时钟，保存后保留用户的开关',()=>{
  assert.equal(model.normalize({}).export.aon,false);
  assert.equal(model.normalize({export:{aon:true}}).export.aon,true);
  assert.equal(model.normalize({export:{aon:'false'}}).export.aon,false);
});

test('内置效果按清单查找不同名的材质，工程优先，共享正在读取的依赖',async()=>{
  const {assetReader}=await import('../src/live/assets.ts');
  const encoder=new TextEncoder();
  const manifest='effects/blurprecise/effect.json';
  const shader='shaders/effects/blur_precise_gaussian.frag', material='materials/effects/blur_precise_gaussian_x.json';
  const paths=[];
  const read=assetReader(async name=>name===shader||name==='materials/day.png'?encoder.encode('local'):null,async name=>{
    paths.push(name);
    if(name===manifest)return encoder.encode(JSON.stringify({dependencies:[shader,material,'shaders/effects/../../no']}));
    return name==='effects/blurprecise/'+material?encoder.encode('nested'):null;
  });
  await read(manifest);
  const [first,second]=await Promise.all([read(material),read(material)]);
  assert.equal(first,second);
  assert.equal(new TextDecoder().decode(first),'nested');
  assert.equal(new TextDecoder().decode(await read(shader)),'local');
  assert.equal(new TextDecoder().decode(await read('materials/day.png.png')),'local');
  assert.equal(await read('shaders/common.h'),null);
  assert.deepEqual(paths,[manifest,'effects/blurprecise/'+material]);
});
