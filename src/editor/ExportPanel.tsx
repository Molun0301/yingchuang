// 导出页：画质与上次导出的结果；录制模式下的循环时长、帧率与首尾过渡。
import type { Build, Device, Project, ThemeDetail } from '../types';
import { Slider, Toggle } from '../controls';
import { Segmented } from '../ui';
import { frameScene, recordSize } from '../live/framing';

type Props = { data: ThemeDetail; project: Project; update: (change: (project: Project) => void, key?: string) => void; device: Device; mode: 'full' | 'native'; build?: Build };
const qualityNames = { compact: '省空间', standard: '标准', high: '高清' } as const;
const when = (time: number) => new Date(time).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export function ExportPanel({ data, project, update, device, mode, build }: Props) {
  const settings = project.export, set = (patch: Partial<Project['export']>, key?: string) => update(p => { p.export = { ...p.export, ...patch }; }, key);
  const framing = frameScene(data.live.sceneSize[0], data.live.sceneSize[1], device.width, device.height, project.framing, project.motion.amount, project.motion.vertical);
  const size = recordSize(device.width, device.height, framing), frames = Math.round(settings.duration * settings.fps);
  const megabytes = Math.max(.5, settings.duration * 3.2 / 8 * size.width * size.height / 613000 * settings.fps / 30);
  return <>
    <div className="inspector-section"><div className="section-title">画质</div>
      <Segmented glass={false} label="导出画质" value={settings.quality} onChange={quality => set({ quality })} options={(['compact', 'standard', 'high'] as const).map(value => ({ value, label: qualityNames[value] }))}/>
      {mode==='native' && data.theme.type==='scene' && settings.quality==='high' &&
        <p className="playback-hint">带特效的视频图层会按动画周期逐帧渲染。需要保留完整视频时可用标准画质。</p>}
      {build && <div className="estimate"><span>上次导出 · {qualityNames[build.quality]}</span><span>{(build.size / 1048576).toFixed(1)} MB · {when(build.createdAt)}</span></div>}
    </div>
    <div className="inspector-section">
      <Toggle label="息屏时钟（AON）" checked={settings.aon} onChange={aon => set({ aon })}/>
      <p className="playback-hint">系统进入背屏息屏显示时，暂停动态壁纸，只保留暗色时钟。是否常亮、显示多久由手机设置决定。</p>
    </div>
    {mode === 'native' && data.theme.type === 'scene' && <div className="inspector-section">
      <div className="section-title">图层动画</div>
      <Toggle label="手动指定周期" checked={settings.layerPeriod > 0} onChange={v => set({ layerPeriod: v ? 4 : 0 })}/>
      {settings.layerPeriod > 0 && <Slider label="动画周期" value={settings.layerPeriod} min={.5} max={12} step={.05} digits={2} suffix=" 秒" onChange={v => set({ layerPeriod: v }, 'layer-period')}/>}
      <p className="playback-hint">{settings.layerPeriod ? '导出时按指定时长截取一轮可重复的烘焙动画。粒子等随机效果仍自动过渡，较长周期会增加包体。' : '默认逐层识别周期。如果动作中途跳回起点，可手动指定一轮动作的时长。'}</p>
    </div>}
    {mode === 'full' && <div className="inspector-section"><div className="section-title">录制</div>
      <Slider label="循环时长" value={settings.duration} min={2} max={30} suffix=" 秒" onChange={v => set({ duration: v }, 'duration')}/>
      <div className="field-heading"><span>帧率</span></div>
      <Segmented glass={false} label="录制帧率" value={String(settings.fps)} onChange={v => set({ fps: Number(v) })} options={[24, 30, 60].map(n => ({ value: String(n), label: `${n} 帧` }))}/>
      <Toggle label="首尾交叉过渡" checked={settings.loop} onChange={v => set({ loop: v })}/>
      {settings.loop && <Slider label="过渡时长" value={settings.fade} min={.1} max={2} step={.1} digits={1} suffix=" 秒" onChange={v => set({ fade: v }, 'fade')}/>}
      <div className="estimate"><span>{size.width} × {size.height}</span><span>{frames} 帧 · 约 {megabytes.toFixed(1)} MB</span></div>
    </div>}
  </>;
}
