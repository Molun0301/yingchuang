import { useState } from 'react';
import { ArrowDown, ArrowUp, ChevronRight, X } from 'lucide-react';
import type { Decoration, Project } from '../types';
import { ColorWell, Slider } from '../controls';
import { Select } from '../Select';

const names = { line:'分隔线', circle:'圆形', border:'边框', gradient:'渐变', png:'图片', xray:'X-ray 底图透视（实验）' };
type Props = { project:Project; update:(change:(p:Project)=>void,key?:string)=>void; onError:(error:Error)=>void };

export function DecorationPanel({project,update,onError}:Props) {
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
      ...(kind==='xray'?{x:.5,y:.5,band:.32,opacity:1}:{})}));
    setSelected(id);
  }
  return <details className="inspector-section advanced"><summary><ChevronRight size={14}/>装饰图层</summary>
    <label className="stack-field"><span>添加装饰</span><Select aria-label="添加装饰" value="" onChange={e=>void add(e.target.value as Decoration['kind'])}>
      <option value="" disabled>选择类型</option>
      {Object.entries(names).map(([kind,label])=><option key={kind} value={kind}>{label}</option>)}
    </Select></label>
    {project.decorations.map((layer,index)=><div key={layer.id} className={'widget-row'+(selected===layer.id?' selected':'')}>
      <button className="widget-row-main" onClick={()=>setSelected(layer.id)}>{names[layer.kind]}</button>
      {layer.id===selected && <>
        <button className="icon-button" aria-label="上移装饰" title="移到上一层" disabled={index===project.decorations.length-1} onClick={()=>move(1)}><ArrowUp size={14}/></button>
        <button className="icon-button" aria-label="下移装饰" title="移到下一层" disabled={index===0} onClick={()=>move(-1)}><ArrowDown size={14}/></button>
        <button className="icon-button" aria-label="移除装饰" onClick={()=>update(p=>{p.decorations=p.decorations.filter(layer=>layer.id!==selected);})}><X size={14}/></button>
      </>}
    </div>)}
    {item && <>
      {item.kind==='xray' ? <>
        <p className="playback-hint">所选图片铺满屏幕，左右倾斜时透过窗口看到下方的动态壁纸。点击「倾斜预览」试一试。</p>
        <Slider label="透视窗口宽度" min={5} max={90} suffix="%" value={Math.round((item.band ?? .32)*100)} onChange={v=>change({band:v/100},'band')}/>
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
  </details>;
}
