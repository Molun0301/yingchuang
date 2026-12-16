import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Heart, Check, SlidersHorizontal, CircleCheck, Ban } from 'lucide-react';
import type { Build, Theme } from '../types';
import { animatedCover, FadeImage, TypeIcon, typeNames } from '../ui';
import { gridLayout, gridRange } from './gridLayout';

const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' });
type Actions = {
  selecting: boolean; deviceName: string; open: (theme: Theme) => void; select: (id: string, shift: boolean) => void;
  favorite: (id: string) => void; onHover: (image: string) => void;
};
type CardProps = Omit<Actions, 'onHover'> & {
  onHover: (theme: Theme) => void; playing: boolean;
  theme: Theme; selected: boolean; saved: boolean; build?: Build;
  width: number; top: number; left: number; cancelHover: () => void;
};

const WallpaperCard = memo(function WallpaperCard({ theme, build, deviceName, selected, selecting, saved,
  open, select, favorite, onHover, cancelHover, playing, width, top, left }: CardProps) {
  return <article className={`wallpaper-card ${selected ? 'selected' : ''} ${selecting ? 'selection-mode' : ''} ${theme.available ? '' : 'unavailable'}`} style={{ width, left, top }} data-testid={`theme-${theme.workshopId || theme.id}`} onMouseLeave={cancelHover} onMouseEnter={() => onHover(theme)}>
      <button className="card-picture" aria-label={theme.missingFile ? `查看${theme.title}缺少的文件` : `编辑 ${theme.title}`} onClick={e => { if (selecting || e.ctrlKey || e.metaKey || e.shiftKey) { select(theme.id, e.shiftKey); } else open(theme); }}>
        <FadeImage src={theme.preview} alt={theme.title} playing={playing}/><span className="card-shade"/><span className="card-sheen"/>
        <span className="card-tags">{theme.type && <span className="card-type"><TypeIcon type={theme.type}/>{typeNames[theme.type] || theme.type}</span>}{theme.preset && <span className="card-type" title={`原壁纸：${theme.preset.baseTitle || theme.preset.base}`}>预设</span>}
          {!!theme.features?.time.length && <span className="card-type feature-chip" title={theme.features.time.map(f=>f.name+' · '+f.reason).join('\n')}>随时间变化</span>}
          {!!theme.features?.xray.length && <span className="card-type feature-chip" title={theme.features.xray.map(f=>f.name+' · '+f.texture).join('\n')}>X-ray</span>}
          {build && <span className="card-type exported" title={`${deviceName} · ${dateFormat.format(build.createdAt)} 导出`}><CircleCheck size={11}/>已导出</span>}
          {!theme.available && !theme.missingFile && <span className="card-type blocked" title={theme.reason}><Ban size={11}/>{theme.preset?.missing ? '缺原壁纸' : '不可用'}</span>}</span>
        {theme.available && <span className="card-edit"><SlidersHorizontal size={13}/>编辑</span>}</button>
      <button className="card-select" aria-label={`${selected ? '取消选择' : '选择'} ${theme.title}`} aria-pressed={selected} onClick={e => { select(theme.id, e.shiftKey); }}>{selected && <Check size={14} strokeWidth={3}/>}</button>
      <button className={`card-favorite ${saved ? 'saved' : ''}`} aria-label={`${saved ? '取消收藏' : '收藏'} ${theme.title}`} onClick={() => favorite(theme.id)}><Heart size={16} fill={saved ? 'currentColor' : 'none'}/></button>
      <div className="card-caption"><h3 title={theme.title}>{theme.title}</h3>{theme.author && <span title={theme.author}>{theme.author}</span>}</div>
      {theme.missingFile && <p className="card-missing-file" title={theme.reason}><Ban size={12}/><span>{theme.reason}</span></p>}
    </article>;
});

type Props = Actions & {
  themes: Theme[]; selected: Set<string>; favorites: Set<string>; builds: Map<string, Build>;
  compact: boolean; liquid: boolean; resetKey: string;
};

export const WallpaperGrid = memo(function WallpaperGrid({ themes, selected, favorites, builds, compact, liquid, resetKey, onHover, ...actions }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0, padding: 0 });
  const layout = useMemo(() => gridLayout(themes, size.width, compact), [themes, size.width, compact]);
  const [range, setRange] = useState({ start: 0, end: 0 });
  const timer = useRef<number | undefined>(undefined);
  const [playing, setPlaying] = useState('');
  const cancelHover = useCallback(() => {
    clearTimeout(timer.current);
    setPlaying('');
  }, []);
  const hover = useCallback(({ id, preview }: Theme) => {
    cancelHover();
    if (preview) timer.current = window.setTimeout(() => {
      onHover(preview);
      if (animatedCover(preview)) setPlaying(id);
    }, 260);
  }, [onHover, cancelHover]);

  useLayoutEffect(() => {
    const node = host.current!;
    function measure() {
      const style = getComputedStyle(node);
      const width = node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const height = node.clientHeight, padding = parseFloat(style.paddingTop);
      setSize(old => old.width === width && old.height === height && old.padding === padding ? old : { width, height, padding });
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [liquid]);

  // 只在用户切换条件时回到顶部。更新收藏、识别标签或打开编辑器不改变浏览位置。
  useLayoutEffect(() => { host.current!.scrollTop = 0; }, [resetKey]);
  useLayoutEffect(() => {
    const node = host.current!;
    function update() {
      cancelHover();
      const next = gridRange(layout, node.scrollTop - size.padding, size.height);
      setRange(old => old.start === next.start && old.end === next.end ? old : next);
    }
    update();
    node.addEventListener('scroll', update, { passive: true });
    return () => { node.removeEventListener('scroll', update); cancelHover(); };
  }, [layout, size, cancelHover, resetKey]);

  const { columns, cardWidth, gap, offsets, height, picture } = layout;
  const cards = [];
  for (let index = range.start; index < Math.min(themes.length, range.end); index++) {
    const theme = themes[index];
    cards.push(<WallpaperCard key={theme.id} {...actions} theme={theme} build={builds.get(theme.id)}
      selected={selected.has(theme.id)} saved={favorites.has(theme.id)} playing={playing === theme.id} onHover={hover} cancelHover={cancelHover}
      width={cardWidth} left={(index % columns) * (cardWidth + gap)} top={offsets[Math.floor(index / columns)]}/>);
  }
  return <div ref={host} className={`library-scroll ${selected.size ? 'with-dock' : ''}`}>
    <div className="wallpaper-grid" style={{ height, '--picture-height': picture + 'px' } as React.CSSProperties}>{cards}</div>
  </div>;
});
