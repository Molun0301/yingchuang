// 组件页：已放到画面上的组件列表 + 添加组件；选中的组件属性紧跟在列表下面。
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Pipette, Palette, Plus, X, Check, Info, AlignLeft, AlignCenter, AlignRight, Clock3, CalendarDays, Moon, Footprints, Route, Flame, Activity, Target, CloudSun, Thermometer, Droplets, Wind, Sunrise, Sunset, BatteryMedium, MessageSquare, PhoneMissed, Type } from 'lucide-react';
import type { ClockRow, FontOption, GraphicStyle, PlateStyle, Project, SavedStyle, ThemeDetail, Widget, WidgetKey } from '../types';
import { ColorWell, ResetButton, Slider, Toggle } from '../controls';
import { Select } from '../Select';
import { Segmented } from '../ui';
import { definitions, model, widgetSpec } from './model';

const graphicModes: Partial<Record<WidgetKey, [GraphicStyle['mode'],string][]>> = {
  time:[['text','数字时钟'],['analog','指针时钟']],
  battery:[['text','数字'],['battery','电池图标'],['bar','进度条']],
  goal:[['text','百分比'],['ring','进度圆环']],
  weather:[['text','文字'],['weather','图标和气温']],
};

export const widgetIcons: Record<WidgetKey, typeof Clock3> = { time: Clock3, date: CalendarDays, week: CalendarDays, lunar: Moon, steps: Footprints, distance: Route, calories: Flame, active: Activity, goal: Target, weather: CloudSun, temperature: Thermometer, range: Thermometer, humidity: Droplets, air: Wind, sunrise: Sunrise, sunset: Sunset, battery: BatteryMedium, sms: MessageSquare, calls: PhoneMissed, text: Type };

type Props = { palette:string[]; canSample:boolean; sampling:"pick"|"palette"|null; onPickColor:()=>void; onExtractPalette:()=>void; styles: SavedStyle[]; onSaveStyle: (name:string,key:WidgetKey,plate:PlateStyle)=>Promise<void>; onDeleteStyle: (id:string)=>Promise<void>; project: Project; update: (change: (project: Project) => void, key?: string) => void; data: ThemeDetail; fonts: FontOption[]; onFonts: (fonts: FontOption[]) => void;
  rows: ClockRow[]; selection: WidgetKey[]; onSelect: (keys: WidgetKey[]) => void; focusFont: WidgetKey | null; onFocused: () => void };

export function WidgetsPanel({ palette, canSample, sampling, onPickColor, onExtractPalette, styles, onSaveStyle, onDeleteStyle, project, update, data, fonts, onFonts, rows, selection, onSelect, focusFont, onFocused }: Props) {
  const [styleName, setStyleName] = useState("");
  const [adding, setAdding] = useState(false), [position, setPosition] = useState<React.CSSProperties>({});
  const fontField = useRef<HTMLLabelElement>(null), addButton = useRef<HTMLButtonElement>(null), picker = useRef<HTMLDivElement>(null);
  const key = selection[selection.length - 1], widget = project.widgets.find(item => item.key === key);
  useEffect(() => {
    if (!focusFont || focusFont !== key) return;
    fontField.current?.querySelector<HTMLButtonElement>('[role=combobox]')?.focus();
    fontField.current?.scrollIntoView({ block: 'center' }); onFocused();
  }, [focusFont, key]);
  // 浮层挂在 body 上：检查器每块都有入场动画、各自是层叠上下文，放在块里会被后面的属性块盖住。
  // 位置按“添加组件”按钮计算，下方放不下就向上展开；与下拉框的做法一致。
  useLayoutEffect(() => {
    if (!adding) return;
    const rect = addButton.current!.getBoundingClientRect(), below = innerHeight - rect.bottom - 12, above = rect.top - 12;
    const downward = below >= Math.min(440, above), width = Math.max(rect.width, 296);
    setPosition({ position: 'fixed', left: Math.min(Math.max(10, rect.left + rect.width / 2 - width / 2), innerWidth - width - 10), width,
      ...(downward ? { top: rect.bottom + 6 } : { bottom: innerHeight - rect.top + 6 }), maxHeight: Math.max(160, Math.min(520, downward ? below : above)) });
    const close = (event: PointerEvent) => { if (!picker.current?.contains(event.target as Node) && !addButton.current?.contains(event.target as Node)) setAdding(false); };
    // Esc 先收起浮层；捕获阶段处理并标记，编辑器就不会跟着关闭。
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); setAdding(false); } };
    const resize = () => setAdding(false);
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', escape, true); addEventListener('resize', resize);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape, true); removeEventListener('resize', resize); };
  }, [adding]);
  const change = (patch: Partial<Widget>, history?: string) => update(p => { const item = p.widgets.find(entry => entry.key === key); if (item) Object.assign(item, patch); }, history);
  const add = (target: WidgetKey) => {
    if (!project.widgets.some(item => item.key === target)) update(p => { p.widgets.push(model.widget(target)); p.showWidgets = true; });
    onSelect([target]); setAdding(false);
  };
  const remove = (target: WidgetKey) => { update(p => { p.widgets = p.widgets.filter(item => item.key !== target); }); onSelect(selection.filter(item => item !== target)); };
  /** 打开组件时没有壁纸字体，给时间、日期、星期挑一款本机常见字体 */
  async function toggle(on: boolean) {
    let initial = '';
    if (on && !data.detail.fontIssue && !data.detail.fonts.length) {
      const available = fonts.length ? fonts : await window.yingchuang.fonts();
      const regular = available.filter(f => !/Bold|Black|Italic|Heavy|粗|斜/i.test(f.label));
      for (const pattern of [/MiSans/i, /Microsoft YaHei|微软雅黑/i, /Noto Sans CJK|思源黑体/i, /DejaVu Sans$/i]) { initial = regular.find(f => pattern.test(f.label))?.value || ''; if (initial) break; }
      initial ||= regular[0]?.value || available[0]?.value || '';
    }
    update(p => { p.showWidgets = on; if (initial) for (const item of p.widgets) if (widgetSpec(item.key).core && !item.font) item.font = initial; });
  }
  const spec = widget ? widgetSpec(widget.key) : null, core = Boolean(spec?.core);
  const modes = widget && graphicModes[widget.key];
  const graphic = widget?.graphic;
  const showText = !graphic || graphic.mode==='text' || graphic.mode==='weather';
  const changeGraphic = (patch: Partial<GraphicStyle>) => { if (graphic) change({graphic:{...graphic,...patch}}); };
  const timeColor = project.widgets.find(item => item.key === 'time')?.color;
  const options = [...data.detail.fonts, ...fonts];
  const time = project.widgets.find(item => item.key === 'time');
  const fontPath = widget?.font || (!core && time?.font) || ('theme:' + (data.detail.sourceFonts?.[core ? key : 'time'] || ''));
  const chosen = options.find(option => option.value === fontPath);
  const renderedFace = rows.find(row => row.key === key)?.fontFace;
  const face = widget?.font ? chosen?.faces?.[widget.art.face] || renderedFace : renderedFace || chosen?.faces?.[0];
  const weights = new Map<number, { file: string; index: number }>();
  for (const option of options) for (const candidate of option.faces || []) {
    if (face && JSON.stringify(candidate.group) === JSON.stringify(face.group) && !candidate.range &&
        (!weights.has(candidate.weight) || option === chosen)) weights.set(candidate.weight, { file: option.value, index: candidate.index });
  }
  useEffect(() => {
    if (!widget?.font || widget.font.startsWith('theme:') || fonts.some(option => option.value === widget.font)) return;
    let active = true;
    void window.yingchuang.fonts(widget.font).then(extra => {
      if (active && extra.some(option => option.value === widget.font)) onFonts([...fonts, ...extra.filter(option => !fonts.some(item => item.value === option.value))]);
    });
    return () => { active = false; };
  }, [widget?.font, fonts]);
  const ink = widget?.color || (core ? data.detail.sourceColors?.[key] : timeColor || data.detail.sourceColors?.time) || '#f8fbff';
  const [r,g,b] = (ink.match(/[a-f\d]{2}/gi) || []).map(channel => parseInt(channel, 16));
  const contrast = .2126*r+.7152*g+.0722*b >= 128 ? '#000000' : '#ffffff';
  const setOutline = (patch: Partial<Widget['art']['outline']>) => widget && change({art: {...widget.art, outline:{...widget.art.outline,...patch}}}, 'outline');
  const setShadow = (patch: Partial<Widget['art']['shadow']>) => widget && change({art: {...widget.art, shadow:{...widget.art.shadow,...patch}}}, 'shadow');
  const group = project.plateGroups.find(item => item.members.length === selection.length && item.members.every(member => selection.includes(member)));
  const plate = selection.length > 1 ? group?.plate ?? definitions.artDefaults.art.plate : widget?.art.plate;
  const setPlate = (patch: Partial<PlateStyle>) => {
    if (!widget || !plate) return;
    if (selection.length === 1) { change({art:{...widget.art, plate:{...plate,...patch}}}, 'plate'); return; }
    const id = group?.id || crypto.randomUUID();
    update(p => {
      const existing = p.plateGroups.find(item => item.id === id);
      if (existing) Object.assign(existing.plate, patch);
      else p.plateGroups.push({id,members:[...selection],plate:{...plate,...patch}});
    }, 'plate-group');
  };
  const cycle=project.textCycle, schedule=data.theme.features?.schedule;
  function clockInput(key:'day'|'night') {
    const value=cycle[key], label=key==='day'?'白天':'夜晚';
    const field=key==='day'?'dayColor':'nightColor';
    const formatted=String(Math.floor(value/60)).padStart(2,'0')+':'+String(value%60).padStart(2,'0');
    return <div className="cycle-row">
      <label>{label}<input type="time" aria-label={label+'开始时间'} value={formatted} onChange={e=>{
        const raw=e.currentTarget.valueAsNumber;
        if(!Number.isFinite(raw))return;
        const minute=Math.floor(raw/60000);
        if(minute===cycle[key==='day'?'night':'day'])return;
        update(p=>{p.textCycle.linked=false;p.textCycle[key]=minute;},'cycle-'+key);
      }}/></label>
      <ColorWell label={label+'文字颜色'} value={cycle[field]} onChange={v=>update(p=>{p.textCycle[field]=v;},'cycle-'+field)}/>
    </div>;
  }
  const sourceNote = spec ? definitions.sources[spec.category as keyof typeof definitions.sources]?.note : undefined;
  return <>
    <div className="inspector-section"><Toggle label="显示组件" checked={project.showWidgets} onChange={v => void toggle(v)}/>
      {project.showWidgets && <>
        <Toggle label="文字随时间变色" checked={cycle.enabled} onChange={enabled=>update(p=>{p.textCycle.enabled=enabled;})}/>
        {cycle.enabled && <div className="text-cycle">
          {schedule && <Toggle label="跟随壁纸昼夜时段" checked={cycle.linked} onChange={linked=>update(p=>{p.textCycle.linked=linked;})}/>}
          {clockInput('day')}{clockInput('night')}
          <p className="playback-hint">按系统时间切换所有文字组件。拖动预览时间轴查看效果。{schedule && cycle.linked?'修改时间会改用自定义时段。':''}关闭变色可恢复原配色。</p>
        </div>}
      </>}
      <div className={`widget-list ${project.showWidgets ? '' : 'muted'}`}>
        {project.widgets.map(item => { const Icon = widgetIcons[item.key]; return <div key={item.key} className={`widget-row ${selection.includes(item.key) ? 'selected' : ''}`}>
          <button className="widget-row-main" onClick={event => onSelect(event.shiftKey ? (selection.includes(item.key) ? selection.filter(k => k !== item.key) : [...selection, item.key]) : [item.key])}><Icon size={15}/><span>{widgetSpec(item.key).name}</span></button>
          <button className="icon-button" aria-label={`移除${widgetSpec(item.key).name}`} title="移除" onClick={() => remove(item.key)}><X size={14}/></button></div>; })}
        <div className="widget-add-anchor">
          <button ref={addButton} className="text-button widget-add" aria-expanded={adding} onClick={() => setAdding(!adding)}><Plus size={14}/>添加组件</button>
          {adding && createPortal(<div ref={picker} className="select-popup widget-picker" style={position} role="dialog" aria-label="添加组件">{definitions.categories.map(category => <div className="widget-category" key={category.key}><h3>{category.name}</h3>
            <div className="widget-grid">{definitions.widgets.filter(item => item.category === category.key).map(item => { const added = project.widgets.some(entry => entry.key === item.key), Icon = widgetIcons[item.key as WidgetKey];
              return <button key={item.key} className={`widget-card ${added ? 'is-visible' : ''}`} onClick={() => add(item.key as WidgetKey)}><Icon size={15}/><span>{item.name}</span>{added && <Check size={11}/>}</button>; })}</div></div>)}</div>, document.body)}
        </div>
      </div>
    </div>
    {widget && spec && <div className="inspector-section widget-settings"><div className="section-title">{spec.name}</div>
      <details className="advanced"><summary>组件样式</summary>
        <form className="template-name" onSubmit={async e => {
          e.preventDefault(); await onSaveStyle(styleName,key,plate ?? widget.art.plate); setStyleName('');
        }}><input aria-label="样式名称" placeholder="样式名称" value={styleName} onChange={e=>setStyleName(e.target.value)}/>
          <button className="icon-button" type="submit" aria-label="保存样式"><Check size={17}/></button>
        </form>
        {styles.map(style=><div className="widget-row" key={style.id}>
          <button className="widget-row-main" title="套用样式" onClick={()=>update(p=>{
            for (const item of p.widgets.filter(entry=>selection.includes(entry.key))) {
              item.font=style.font; item.color=style.color;
              item.art={...structuredClone(style.art),spacing:item.art.spacing, ...(group?{plate:item.art.plate}:{})};
              if (item.clockDesign) for (const part of ['hour','minute','second'] as const) {
                item.clockDesign[part].color=style.clockColors?.[part] ?? '';
              }
            }
            if (group) p.plateGroups.find(item=>item.id===group.id)!.plate={...style.art.plate};
          })}>{style.name}</button><button className="icon-button" aria-label={'移除样式 '+style.name} onClick={()=>void onDeleteStyle(style.id)}><X size={14}/></button>
        </div>)}
      </details>
      <div className="two-fields"><label>横向位置<input aria-label={`${spec.name}横向位置`} type="number" min={0} max={100} step={.1} value={Number((widget.x * 100).toFixed(1))} onChange={e => change({ x: Number(e.target.value) / 100 }, 'widget-x')}/></label>
        <label>纵向位置<input aria-label={`${spec.name}纵向位置`} type="number" min={0} max={100} step={.1} value={Number((widget.y * 100).toFixed(1))} onChange={e => change({ y: Number(e.target.value) / 100 }, 'widget-y')}/></label></div>
      {modes && <label className="stack-field"><span>显示样式</span><Select aria-label={spec.name+'显示样式'} value={graphic!.mode}
        onChange={e=>changeGraphic({mode:e.target.value as GraphicStyle['mode']})}>
        {modes.map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </Select></label>}
      {graphic?.mode==='analog' && ([
        ['dial','表盘',[['none','无'],['ring','圆框'],['solid','填色表盘']]],
        ['hands','指针',[['classic','经典'],['slim','纤细']]],
        ['ticks','刻度',[['none','无'],['hour','小时刻度'],['minute','分钟刻度']]],
      ] as const).map(([key,label,options])=><label key={key} className="stack-field"><span>{label}</span>
        <Select aria-label={label} value={graphic[key]} onChange={e=>changeGraphic({[key]:e.target.value})}>
          {options.map(([value,text])=><option key={value} value={value}>{text}</option>)}
        </Select></label>)}
      {showText && <label ref={fontField} className="stack-field"><span>字体</span><Select aria-label={`${spec.name}字体`} value={widget.font} onChange={async e => {
        const value = e.target.value;
        if (value === '__file') {
          const file = await window.yingchuang.chooseFile('font');
          if (file) change({ font: file, art: { ...widget.art, weight: null, face: 0 } });
        } else change({ font: value, art: { ...widget.art, weight: null, face: 0 } });
      }}><option value="">{core ? '壁纸原字体' : '跟随时间字体'}</option>{data.detail.fonts.length > 0 && <optgroup label="壁纸内置字体">{data.detail.fonts.map((f, i) => <option key={i} value={f.value}>{f.label}</option>)}</optgroup>}
        <optgroup label="本机字体">{fonts.map((f, i) => <option key={i} value={f.value}>{f.label}</option>)}</optgroup><option value="__file">选择字体文件…</option></Select></label>}
      {showText && (face?.range ? <Slider label="字重" value={widget.art.weight ?? face.weight} min={face.range[0]} max={face.range[1]}
        onChange={weight => change({ art: { ...widget.art, weight } }, 'widget-weight')}/>
        : face && <label className="stack-field"><span>字重</span><Select aria-label={spec.name + '字重'} value={String(face.weight)} onChange={e => {
          const target = weights.get(Number(e.target.value));
          if (target) change({ font: target.file, art: { ...widget.art, weight: null, face: target.index } });
        }}>{[...new Set([...weights.keys(), face.weight])].sort((a, b) => a - b).map(weight => <option key={weight} value={weight}>{weight}</option>)}</Select></label>)}
      <Slider label={showText ? "字号" : "图形大小"} value={widget.size} min={10} max={180} onChange={v => change({ size: v }, 'widget-size')}/>
      {showText && (widget.key === 'time' || widget.key === 'date' || ('format' in spec && /\{(?!wx|air|lm|ld)/.test(spec.format!))) &&
        <Slider label="数字间距" min={0} max={30} value={widget.art.spacing} onChange={spacing => change({ art: { ...widget.art, spacing } }, 'spacing')}/>}
      <div className="color-field"><span>{cycle.enabled && showText?'原配色':'颜色'}</span><div className="color-controls"><ColorWell label={`${spec.name}颜色`} value={widget.color || (core ? data.detail.sourceColors?.[widget.key] : timeColor || data.detail.sourceColors?.time) || '#ffffff'} onChange={value => change({ color: value }, 'widget-color')}/>
        <ResetButton label={core ? '使用壁纸原颜色' : '跟随时间颜色'} onClick={() => change({ color: '' })}/>
        <button className="icon-button" aria-label="吸管取色" title="点选壁纸上的颜色" disabled={!canSample || Boolean(sampling)} onClick={onPickColor}><Pipette size={15}/></button>
        <button className="icon-button" aria-label="提取配色" title="从当前壁纸画面提取配色" disabled={!canSample || Boolean(sampling)} onClick={onExtractPalette}><Palette size={15}/></button>
      </div></div>
      {sampling==='pick' && <div className="hint" role="status">点击画面取色，Esc 退出</div>}
      {palette.length > 0 && <div className="preview-palette">{palette.map(color=><button key={color} type="button"
        title={color} aria-label={'使用 '+color} style={{background:color}} onClick={()=>change({color},'widget-color')}/>)}</div>}
      {showText && <><Toggle label="描边" checked={widget.art.outline.enabled} onChange={enabled => setOutline({enabled})}/>
      {widget.art.outline.enabled && <>
        <div className="color-field"><span>描边颜色</span><ColorWell label="描边颜色" value={widget.art.outline.color || contrast} onChange={color => setOutline({color})}/></div>
        <Slider label="描边粗细" min={0} max={12} step={.25} digits={2} value={widget.art.outline.width} onChange={width => setOutline({width})}/>
      </>}
      <Toggle label="阴影" checked={widget.art.shadow.enabled} onChange={enabled => setShadow({enabled})}/>
      {widget.art.shadow.enabled && <>
        <div className="color-field"><span>阴影颜色</span><ColorWell label="阴影颜色" value={widget.art.shadow.color || contrast} onChange={color => setShadow({color})}/></div>
        <Slider label="阴影方向" min={0} max={360} suffix="°" value={widget.art.shadow.angle} onChange={angle => setShadow({angle})}/>
        <Slider label="阴影距离" min={0} max={32} value={widget.art.shadow.distance} onChange={distance => setShadow({distance})}/>
        <Slider label="阴影模糊" min={0} max={24} value={widget.art.shadow.blur} onChange={blur => setShadow({blur})}/>
        <Slider label="阴影不透明度" min={0} max={100} suffix="%" value={Math.round(widget.art.shadow.opacity*100)} onChange={v => setShadow({opacity:v/100})}/>
      </>}
      </>}
      <div className="alignment-field"><span>对齐</span><Segmented glass={false} label={`${spec.name}对齐`} value={widget.align} onChange={align => change({ align })}
        options={([['left', AlignLeft, '左对齐'], ['center', AlignCenter, '居中'], ['right', AlignRight, '右对齐']] as const).map(([value, Icon, title]) => ({ value, label: '', icon: <Icon size={15} aria-label={`${spec.name}${title}`}/>, title }))}/></div>
      {graphic?.mode==='text' && 'format' in spec && <Toggle label="显示单位与标签" checked={widget.label} onChange={v => change({ label: v })}/>}
      {widget.key === 'text' && <label className="stack-field"><span>自定义文字</span><input aria-label="自定义文字" maxLength={40} value={widget.text ?? ''} onChange={e => change({ text: [...e.target.value].slice(0, 40).join('') }, 'widget-text')}/></label>}
      {graphic?.mode==='text' && 'lang' in spec && spec.lang && <label className="stack-field"><span>语言</span><Select aria-label={`${spec.name}语言`} value={widget.language} onChange={e => change({ language: e.target.value as 'zh' | 'en' })}><option value="zh">中文</option><option value="en">英文</option></Select></label>}
      {graphic?.mode==='analog' && <Toggle label="显示秒针" checked={widget.seconds === true} onChange={seconds=>change({seconds})}/>}
      {widget.key === 'time' && graphic?.mode==='text' && <><label className="stack-field"><span>时间格式</span><Select aria-label="时间格式" value={widget.hourFormat ?? 'auto'} onChange={e => change({ hourFormat: e.target.value as Widget['hourFormat'] })}><option value="auto">跟随壁纸</option><option value="24">24 小时</option><option value="12">12 小时</option></Select></label>
        <Toggle label="显示秒数" checked={widget.seconds === true} onChange={v => change({ seconds: v })}/>
        <div className="alignment-field"><span>时钟排版</span><Segmented label="时钟排版" glass={false} value={widget.clockDesign!.layout}
          options={[{ value: 'horizontal', label: '横排' }, { value: 'stacked', label: '上下两行' }]}
          onChange={layout => change({clockDesign: { ...widget.clockDesign!, layout }})}/></div>
        {([['hour','小时'],['minute','分钟'],['second','秒']] as const).filter(([part]) => part !== 'second' || widget.seconds).map(([part, label]) => {
          const design = widget.clockDesign!, style = design[part];
          const set = (patch: Partial<typeof style>) => change({clockDesign: { ...design, [part]: { ...style, ...patch } }}, 'clock-'+part);
          return <div key={part}><Slider label={label+'大小'} min={35} max={200} suffix="%" value={Math.round(style.scale*100)} onChange={v => set({scale:v/100})}/>
            <div className="color-field"><span>{label}颜色</span><div className="color-controls">
              <ColorWell label={label+'颜色'} value={style.color || widget.color || data.detail.sourceColors?.time || '#f8fbff'} onChange={color => set({color})}/>
              <ResetButton label={'跟随时间颜色 · '+label} onClick={() => set({color:''})}/></div></div></div>;
        })}</>}
      {plate && <>
        <Toggle label={selection.length > 1 ? '组合底板' : '组件底板'} checked={plate.enabled} onChange={enabled => setPlate({enabled})}/>
        {plate.enabled && <>
          <div className="color-field"><span>底板颜色</span><ColorWell label="底板颜色" value={plate.color} onChange={color => setPlate({color})}/></div>
          <Slider label="底板不透明度" min={0} max={100} suffix="%" value={Math.round(plate.opacity*100)} onChange={v => setPlate({opacity:v/100})}/>
          <Slider label="底板边距" min={0} max={60} value={plate.padding} onChange={padding => setPlate({padding})}/>
          <Slider label="底板圆角" min={0} max={100} value={plate.radius} onChange={radius => setPlate({radius})}/>
        </>}
      </>}
      {sourceNote && <div className="hint widget-source"><Info size={13}/>{sourceNote}</div>}
    </div>}
  </>;
}
