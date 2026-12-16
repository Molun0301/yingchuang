// 在实际 Electron 窗口中检查小窗口、缩放、下拉和组件编辑。
const {_electron:electron}=require('playwright');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {Store}=require('../desktop/store.cjs');

(async()=>{
  const root=path.resolve(__dirname,'..'),output=path.join(root,'test-results/窗口验收');
  fs.mkdirSync(output,{recursive:true});
  // 每次从空数据目录开始，避免上次运行留下的设置（如已读版本）影响界面。
  const data=path.join(output,'数据');fs.rmSync(data,{recursive:true,force:true});const store=new Store(data);
  store.data.settings.roots=[path.join(root,'test-results/窗口样例')];
  store.data.settings.update={auto:false,seenVersion:require('../package.json').version};store.save();
  const packaged=process.env.YINGCHUANG_PACKAGED_APP;
  const app=await electron.launch({...(packaged?{executablePath:path.resolve(packaged)}:{}),args:[...(packaged?[]:[root]),'--force-device-scale-factor=1.5'],env:{...process.env,YINGCHUANG_DATA_DIR:data,
    YINGCHUANG_PYTHON:process.env.YINGCHUANG_PYTHON || (process.platform==='win32'?path.join(root,'runtime/win/python.exe'):path.join(root,'.venv/bin/python')),YINGCHUANG_DISABLE_GPU:process.platform==='win32'?'0':'1'}});
  const errors=[],measurements=[];
  try{
    const page=await app.firstWindow();page.on('pageerror',error=>errors.push(error.message));
    await page.getByPlaceholder('搜索壁纸').fill('窗口回归样例');
    await page.locator('.card-picture').waitFor();
    await page.locator('.feature-chip').waitFor();
    assert.deepEqual(await page.locator('.feature-chip').allTextContents(),['X-ray']);
    await page.getByRole('tab',{name:/X-ray/}).click();
    await page.locator('.card-picture').click();
        await page.locator('canvas[data-scene-ready=true]').waitFor();
    // 实时渲染页仍在播放时，静止的上层画布仅需刷新时钟。
    const paints=await page.locator('canvas[data-scene-ready=true]').evaluate(async canvas=>{
      const context=canvas.getContext('2d'),clear=context.clearRect;
      let count=0;
      context.clearRect=function(...args){count++;return clear.apply(this,args);};
      try{await new Promise(resolve=>setTimeout(resolve,1100));return count;}
      finally{context.clearRect=clear;}
    });
    console.log('静止时 1.1 秒内上层画布重绘次数',paints);
    assert(paints<=6);
    await page.locator('.inspector-tabs').getByRole('tab',{name:'组件',exact:true}).click();
    const cycle=page.getByRole('switch',{name:'文字随时间变色'});
    await cycle.check();
    assert.equal(await page.getByLabel('白天文字颜色',{exact:true}).inputValue(),'#000000');
    assert.equal(await page.getByLabel('夜晚文字颜色',{exact:true}).inputValue(),'#ffffff');
    await page.getByLabel('白天开始时间').fill('08:16');
    await page.getByLabel('预览时刻').fill('496');
    await cycle.uncheck();
    await page.getByRole('combobox',{name:'时间格式'}).click();await page.getByRole('option',{name:'12 小时',exact:true}).click();
    assert.match(await page.getByRole('combobox',{name:'时间格式'}).innerText(),/12 小时/);
    await page.locator('.inspector-tabs').getByRole('tab',{name:'壁纸设置',exact:true}).click();
    await page.getByRole('combobox',{name:'样例下拉列表'}).click();
    await page.getByRole('textbox',{name:'搜索样例下拉列表'}).fill('24');await page.getByRole('option',{name:'选项 24',exact:true}).click();
    assert.match(await page.getByRole('combobox',{name:'样例下拉列表'}).innerText(),/24/);
    await page.locator('.inspector-tabs').getByRole('tab',{name:'画面',exact:true}).click();
    await page.getByRole('button',{name:'一键开启透视'}).click();
    await page.getByRole('button',{name:'关闭透视'}).waitFor({timeout:8000});
    // 小窗口里模式浮标会盖住手指下方的透视内容。
    await page.locator('.preview-badge').waitFor({state:'hidden',timeout:3000});
    const canvas=page.getByTestId('wallpaper-canvas');
    const area=await canvas.boundingBox();
    const checkSpot=async(x,y,visible)=>{
      const limit=Date.now()+8000;
      let color;
      do {
        color=await app.evaluate(async({BrowserWindow},point)=>{
          const shot=await BrowserWindow.getAllWindows()[0].webContents.capturePage({...point,width:2,height:2});
          return [...shot.toBitmap().subarray(0,4)];
        },{x:Math.round(area.x+x*area.width),y:Math.round(area.y+y*area.height)});
        const [b,g,r,a]=color;
        if(color.length===4 && (r>230&&g<25&&b>100&&b<155&&a>245)===visible)return;
        await page.waitForTimeout(80);
      }while(Date.now()<limit);
      throw Error('窗口透视采样不符 '+JSON.stringify({x,y,visible,color}));
    };
    const moveSpot=(x,y)=>page.mouse.move(area.x+x*area.width,area.y+y*area.height);
    await moveSpot(.48,.26);await page.mouse.down();
    await checkSpot(.48,.26,true);
    await moveSpot(.8,.76);
    await checkSpot(.8,.76,true);await checkSpot(.48,.26,false);
    await page.mouse.up();await checkSpot(.8,.76,false);
    await page.getByRole('button',{name:'关闭透视'}).click();
    console.log('一键识别、按住、二维拖动和松开收起通过');
    const light=page.getByRole('switch',{name:'低负载预览'});
    await light.check(); assert(await light.isChecked()); await light.uncheck();
    await page.locator('.inspector-tabs').getByRole('tab',{name:'导出',exact:true}).click();
    const manual=page.getByRole('switch',{name:'手动指定周期'});
    await manual.check();
    const period=page.getByRole('spinbutton',{name:'动画周期数值'});
    await period.fill('3.15'); assert.equal(await period.inputValue(),'3.15');
    await manual.uncheck(); assert(!await period.isVisible());
    await page.locator('.inspector-tabs').getByRole('tab',{name:'画面',exact:true}).click();
    const input=page.getByRole('spinbutton',{name:'缩放数值',exact:true}),before=Number(await input.inputValue());
    await canvas.hover();await page.mouse.wheel(0,-160);assert(Number(await input.inputValue())>before);
    for(const [width,height] of [[1280,800],[960,640],[850,560]]){
      await app.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setSize(...size),[width,height]);
      await page.waitForFunction(size=>innerWidth===size[0]&&innerHeight===size[1],[width,height]);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      await page.locator('.inspector-tabs').getByRole('tab',{name:'组件',exact:true}).click();await page.getByRole('combobox',{name:'时间字体'}).click();
      const box=await page.locator('.select-popup').boundingBox();
      assert(box.x>=0&&box.y>=0&&box.x+box.width<=width+1&&box.y+box.height<=height+1);
      await page.screenshot({path:path.join(output,`${width}x${height}.png`)});
      await page.keyboard.press('Escape');assert(await page.getByRole('dialog').isVisible());
      const footer=await page.locator('.editor-footer').boundingBox();assert(footer.y+footer.height<=height+1);
      measurements.push({width,height,menu:box,footer});
    }
    assert.deepEqual(errors,[]);
    const graphics=await app.evaluate(({app})=>app.getGPUFeatureStatus());
    fs.writeFileSync(path.join(output,'结果.json'),JSON.stringify({platform:process.platform,scale:1.5,graphics,measurements,errors},null,2));
    console.log('窗口、菜单、组件和滚轮检查通过');
  }finally{await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
