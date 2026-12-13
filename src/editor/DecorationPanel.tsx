import { useState } from 'react';
import { ArrowDown, ArrowUp, ChevronRight, X } from 'lucide-react';
import type { Decoration, Project } from '../types';
import { ColorWell, Slider, Toggle } from '../controls';
import { Select } from '../Select';

const names = { line:'分隔线', circle:'圆形', border:'边框', gradient:'渐变', png:'图片', xray:'X-ray 自选封面' };
type Props = { features?:import('../types').SceneFeatures; themeId:string; layered:boolean; onInteract:(value:boolean)=>void; project:Project; update:(change:(p:Project)=>void,key?:string)=>void; onError:(error:Error)=>void };

export function DecorationPanel({features,themeId,layered,onInteract,project,update,onError}:Props) {
  const [checking,setChecking] = useState(false);
  const automatic = project.decorations.find(layer=>layer.kind==='xray' && layer.auto);
  function lensControls(layer:Decoration) {
    function set(key:'band'|'feather',value:number) {
      update(p=>{
        const current=p.decorations.find(d=>d.id===layer.id);
        if (current) current[key]=value/100;
      },'xray-'+layer.id+'-'+key);
    }
    return <>
      <Slider label="透视直径" min={5} max={90} suffix="%" value={Math.round((layer.band??.42)*100)} onChange={v=>set('band',v)}/>
      <Slider label="边缘羽化" min={10} max={100} suffix="%" value={Math.round((layer.feather??.7)*100)} onChange={v=>set('feather',v)}/>
    </>;
  }
  async function toggleXray() {
    if (automatic) {
      update(p=>{p.decorations=p.decorations.filter(layer=>layer.id!==automatic.id);});
      onInteract(false);
      return;
    }
    const layer: Decoration = {id:crypto.randomUUID(),kind:'xray',auto:true,touch:true,band:.42,feather:.7,
      x:.5,y:.5,width:210,height:90,color:'#ffffff',opacity:1,angle:0,thickness:2,endColor:'#ffffff'};
    setChecking(true);
    try {
      // 先验证能读取隐藏图，避免把无法导出的装饰写进作品。
      await window.yingchuang.clock(themeId,{...project,decorations:[...project.decorations,layer]});
      update(p=>{p.decorations.push(layer);});
      onInteract(true);
    } catch(error) { onError(error as Error); }
    finally { setChecking(false); }
  }
  const [selected,setSelected] = useState('');
  const item = project.decorations.find(layer=>layer.id===selected);
  const change = (patch:Partial<Decoration>,key:string) => update(p=>{
    const layer = p.decorations.find(layer=>layer.id===selected);
    if (layer) Object.assign(layer,patch);
  },'decoration-'+selected+'-'+key);
  function move(change:number) {
    update(p=>{
      const index=p.decorations.findIndex(layer=>layer.id===selected);
      const target=index+change;
      [p.decorations[index],p.decorations[target]]=[p.decorations[target],p.decorations[index]];
    });
  }
  async function add(kind:Decoration['kind']) {
    const id=crypto.randomUUID();
    let file: string | null = null;
    if (kind==='png' || kind==='xray') {
      try { file=await window.yingchuang.importDecoration(); }
      catch(error) { onError(error as Error); return; }
      if (!file) return;
    }
    update(p=>p.decorations.push({id,kind,x:.67,y:.55,width:kind==='circle'?90:210,height:kind==='line'?20:90,
      color:'#f5e7d1',endColor:'#ad6284',opacity:.9,angle:0,thickness:2,...(file?{file}:{}),
      ...(kind==='xray'?{x:.5,y:.5,band:.42,feather:.7,opacity:1,touch:true}:{})}));
    if(kind==='xray') onInteract(true);
    setSelected(id);
  }
  return <>
    {((layered && (!features || features.unknown || features.xray.length>0)) || automatic) && <div className="inspector-section">
      <div className="section-title">X-ray 透视
        <button className="button secondary" disabled={checking} onClick={()=>void toggleXray()}>
          {checking?'识别中…':automatic?'关闭透视':'一键开启透视'}
        </button>
      </div>
      <p className="playback-hint">{automatic
        ? layered?'按住预览画面拖动，松开收起。背屏跟手效果取决于机型的触摸支持。':'自动透视需要切回图层模式。'
        :'自动读取原壁纸的 X-ray 隐藏图层。仅支持标准混合纹理。'}</p>
      {!!features?.xray.length && <details className="feature-detail"><summary>检测到 {features.xray.length} 个 X-ray 引用</summary>
        {features.xray.map((item,i)=><p key={i}>{item.name} · 图层 {item.id} → {item.texture}</p>)}
        <p>仅使用当前可见图层上已启用且能读取的混合纹理。</p></details>}
      {automatic && lensControls(automatic)}
    </div>}
    <details className="inspector-section advanced"><summary><ChevronRight size={14}/>装饰图层</summary>
    <label className="stack-field"><span>添加装饰</span><Select aria-label="添加装饰" value="" onChange={e=>void add(e.target.value as Decoration['kind'])}>
      <option value="" disabled>选择类型</option>
      {Object.entries(names).map(([kind,label])=><option key={kind} value={kind}>{label}</option>)}
    </Select></label>
    {project.decorations.map((layer,index)=>!layer.auto && <div key={layer.id} className={'widget-row'+(selected===layer.id?' selected':'')}>
      <button className="widget-row-main" onClick={()=>setSelected(layer.id)}>{names[layer.kind]}</button>
      {layer.id===selected && <>
        <button className="icon-button" aria-label="上移装饰" title="移到上一层" disabled={index===project.decorations.length-1} onClick={()=>move(1)}><ArrowUp size={14}/></button>
        <button className="icon-button" aria-label="下移装饰" title="移到下一层" disabled={index===0} onClick={()=>move(-1)}><ArrowDown size={14}/></button>
        <button className="icon-button" aria-label="移除装饰" onClick={()=>update(p=>{p.decorations=p.decorations.filter(layer=>layer.id!==selected);})}><X size={14}/></button>
      </>}
    </div>)}
    {item && <>
      {item.kind==='xray' ? <>
        <Toggle label="跟随手指" checked={!!item.touch} onChange={touch=>{change({touch},'touch');onInteract(true);}}/>
        <p className="playback-hint">{item.touch?'在「跟手预览」按住拖动，透过封面看下方壁纸。松开后恢复封面。':'在「倾斜预览」左右移动鼠标，透过封面看下方壁纸。'}</p>
        {lensControls(item)}
      </> : <>
      <Slider label="装饰水平位置" min={0} max={100} suffix="%" value={item.x*100} onChange={x=>change({x:x/100},'x')}/>
      <Slider label="装饰垂直位置" min={0} max={100} suffix="%" value={item.y*100} onChange={y=>change({y:y/100},'y')}/>
      <Slider label="装饰宽度" min={2} max={976} value={item.width} onChange={width=>change({width},'width')}/>
      <Slider label="装饰高度" min={2} max={596} value={item.height} onChange={height=>change({height},'height')}/>
      </>}
      <Slider label="装饰不透明度" min={0} max={100} suffix="%" value={item.opacity*100} onChange={v=>change({opacity:v/100},'opacity')}/>
      {item.kind!=='png' && item.kind!=='xray' && <div className="color-field"><span>装饰颜色</span><ColorWell label="装饰颜色" value={item.color} onChange={color=>change({color},'color')}/></div>}
      {item.kind==='gradient' && <div className="color-field"><span>渐变结束颜色</span><ColorWell label="渐变结束颜色" value={item.endColor} onChange={endColor=>change({endColor},'endColor')}/></div>}
      {(item.kind==='line'||item.kind==='border') && <Slider label="线条粗细" min={1} max={24} value={item.thickness} onChange={thickness=>change({thickness},'thickness')}/>}
      {(item.kind==='line'||item.kind==='gradient') && <Slider label="装饰方向" min={0} max={360} suffix="°" value={item.angle} onChange={angle=>change({angle},'angle')}/>}
    </>}
  </details></>;
}
