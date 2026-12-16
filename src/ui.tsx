// 通用界面组件：滑动指示的分段控件、侧栏指示条、环境背景。
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Layers, Film, Globe, AppWindow, Image as ImageIcon } from 'lucide-react';
import { Glass } from './appearance';

export type ToastKind = 'success' | 'error' | 'info';
/** 提示条上的操作按钮，例如“查看”“在 Steam 打开原壁纸” */
export type ToastAction = { label: string; run: () => void };
export const typeNames: Record<string, string> = { scene: '场景', video: '视频', web: '网页', image: '图片', application: '应用' };
const typeIcons: Record<string, typeof Layers> = { scene: Layers, video: Film, web: Globe, image: ImageIcon, application: AppWindow };
export function TypeIcon({ type, size = 12 }: { type: string; size?: number }) { const Icon = typeIcons[type] || Layers; return <Icon size={size} strokeWidth={2}/>; }
export function Logo() { return <span className="brand-mark" aria-hidden="true"><span/><span/><i/></span>; }

type SegmentOption<T extends string> = { value: T; label: ReactNode; icon?: ReactNode; count?: number; title?: string };

/** 指示块根据选中项实际位置滑动，文字长度不同也能对齐 */
export function Segmented<T extends string>({ value, options, onChange, label, className = '', glass = true }:
  { value: T; options: SegmentOption<T>[]; onChange: (value: T) => void; label: string; className?: string; glass?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const host = ref.current;
    if (!host) return;
    const measure = () => {
      const active = host.querySelector<HTMLElement>('[aria-selected="true"]');
      setBox(active ? { x: active.offsetLeft, w: active.offsetWidth } : null);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [value, options.length]);
  const body = <>
    {box && <span className="segment-indicator" style={{ transform: `translateX(${box.x}px)`, width: box.w }}/>}
    {options.map(option => <button key={option.value} type="button" role="tab" aria-selected={option.value === value} title={option.title}
      className={option.value === value ? 'active' : ''} onClick={() => onChange(option.value)}>
      {option.icon}{option.label && <span>{option.label}</span>}{option.count !== undefined && <small>{option.count}</small>}
    </button>)}
  </>;
  return glass
    ? <Glass className={`segmented-control ${className}`} role="tablist" aria-label={label}><div ref={ref} className="segment-track">{body}</div></Glass>
    : <div className={`segmented-control flat ${className}`} role="tablist" aria-label={label}><div ref={ref} className="segment-track">{body}</div></div>;
}

/** 竖向导航的选中指示条 */
export function useNavIndicator(active: string) {
  const ref = useRef<HTMLElement>(null);
  const [box, setBox] = useState<{ y: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const host = ref.current;
    if (!host) return;
    const measure = () => {
      const item = host.querySelector<HTMLElement>(`[data-nav="${active}"]`);
      setBox(item ? { y: item.offsetTop, h: item.offsetHeight } : null);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [active]);
  return { ref, indicator: box ? <span className="nav-indicator" style={{ transform: `translateY(${box.y}px)`, height: box.h }}/> : null };
}

/** 用一张缩小的静帧给玻璃和动图封面打底。直接显示画布，避免同步编码和重新解码。 */
function loadPoster(src: string, limit: number, show: (canvas: HTMLCanvasElement) => void) {
  const image = new Image();
  image.decoding = 'async';
  image.onload = () => {
    const ratio = Math.min(1, limit / Math.max(image.naturalWidth, image.naturalHeight, 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    show(canvas);
  };
  image.src = src;
  return () => { image.onload = null; image.removeAttribute('src'); };
}

export function Ambient({ image, enabled }: { image: string; enabled: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current!;
    if (!enabled || !image) { host.replaceChildren(); return; }
    return loadPoster(image, 480, canvas => {
      const blur = Math.round(Math.min(28, Math.max(3, Math.max(innerWidth, innerHeight) * 1.24 / Math.max(canvas.width, canvas.height) * .9)));
      canvas.className = 'ambient-layer';
      canvas.style.setProperty('--ambient-blur', blur + 'px');
      host.append(canvas);
      if (host.childElementCount > 2) host.firstElementChild!.remove();
    });
  }, [image, enabled]);
  return <div className={`ambient ${enabled ? '' : 'off'}`} aria-hidden="true">
    <div ref={ref}/>
    <div className="ambient-wash"/>
    <div className="ambient-grain"/>
  </div>;
}

export const animatedCover = (src: string) => /\.(gif|webp|apng)$/i.test(src);

/** 仅在鼠标停留的卡片播放原始动图。离开后移除图片，避免整屏持续解码和合成。 */
function MotionCover({ src, alt, playing }: { src: string; alt: string; playing: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => loadPoster(src, 640, canvas => {
    canvas.className = 'fade-image loaded';
    ref.current!.replaceChildren(canvas);
  }), [src]);
  return <span className="motion-cover" role="img" aria-label={alt}>
    <span ref={ref} hidden={playing}/>
    {playing && <img className="fade-image loaded" src={src} decoding="async" alt="" draggable="false"/>}
  </span>;
}

/** 图片加载完成后淡入。 */
export function FadeImage({ src, alt, playing }: { src: string; alt: string; playing: boolean }) {
  const [loaded, setLoaded] = useState('');
  if (!src) return null;
  if (animatedCover(src)) return <MotionCover key={src} src={src} alt={alt} playing={playing}/>;
  return <img className={`fade-image ${loaded === src ? 'loaded' : ''}`} src={src} alt={alt} decoding="async" draggable="false"
    onLoad={() => setLoaded(src)} onError={() => setLoaded(src)}/>;
}
