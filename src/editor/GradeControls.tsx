import type { ColorGrade } from '../types';
import { Select } from '../Select';
import { ResetButton, Slider } from '../controls';
import { gradePresets as presets, artDefaults } from '../../core/组件.json';

const channels = [['brightness','亮度'],['contrast','对比度'],['saturation','饱和度'],['warmth','冷暖']] as const;

export function gradeMatrix(grade: ColorGrade) {
  const preset = presets[grade.preset];
  const [light, contrast, saturation, warmth] = channels.map(([key]) =>
    Math.max(-100, Math.min(100, grade[key] + preset[key]*grade.strength))/100);
  if (![light, contrast, saturation, warmth].some(Boolean)) return null;
  const gain = 1 + contrast*.4, sat = 1 + saturation*.5 + Math.min(0,saturation)*.5;
  const luma = [.2126,.7152,.0722];
  return luma.flatMap((_, index) => [...luma.map((weight, channel) => gain*((1-sat)*weight + (index===channel ? sat : 0))),
    0, (1-gain)*.5 + light*.35 + (1-index)*warmth*.18]).concat(0,0,0,1,0);
}

export function GradeControls({grade, onChange, compare, layered}: {grade: ColorGrade; onChange: (patch: Partial<ColorGrade>, key?: string) => void; compare: (raw: boolean) => void; layered:boolean}) {
  return <div className="inspector-section">
    <div className="section-title">调色<ResetButton label="重置调色" onClick={() => onChange({ ...artDefaults.grade, preset:'none' })}/></div>
    <label className="stack-field"><span>预设</span><Select aria-label="调色预设" value={grade.preset} onChange={e => onChange({preset:e.target.value as ColorGrade['preset']})}>
      {Object.entries(presets).map(([value,preset]) => <option key={value} value={value}>{preset.label}</option>)}
    </Select></label>
    {grade.preset !== 'none' && <Slider label="预设强度" value={Math.round(grade.strength*100)} min={0} max={100} suffix="%" onChange={v => onChange({strength:v/100},'grade-strength')}/>}
    {channels.map(([key,label]) => <Slider key={key} label={label} value={grade[key]} min={-100} max={100} onChange={v => onChange({[key]:v},'grade-'+key)}/>)}
    <button type="button" className="button secondary" onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); compare(true); }}
      onLostPointerCapture={() => compare(false)} onPointerUp={() => compare(false)} onBlur={() => compare(false)}
      onKeyDown={event => { if (event.key===' ' || event.key==='Enter') compare(true); }}
      onKeyUp={event => { if (event.key===' ' || event.key==='Enter') compare(false); }}>按住看原图</button>
    {layered && gradeMatrix(grade) && <div className="hint">调色较强时，半透明图层叠加处的导出颜色可能略有差异。</div>}
  </div>;
}
