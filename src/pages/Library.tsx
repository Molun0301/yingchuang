// 壁纸库与我的收藏：筛选、搜索、多选；卡片标注预设、已导出与不可用；多选后可套用排版或转换。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Images, Heart, Search, Plus, RefreshCw, X, CheckCheck, LoaderCircle, CheckSquare2, LayoutGrid, Grid3x3, ArrowDownToLine, LayoutTemplate, Ban } from 'lucide-react';
import type { AppState, Theme } from '../types';
import { Glass, type Appearance } from '../appearance';
import { Segmented, TypeIcon, type ToastAction, type ToastKind } from '../ui';
import { WallpaperGrid } from './WallpaperGrid';
import { Select } from '../Select';

export function EmptyArt({ icon }: { icon: React.ReactNode }) { return <div className="empty-art"><span/><span>{icon}</span></div>; }
/** 液态玻璃下工具条右侧是一块悬浮的玻璃，卡片从它下面滚过；磨砂下保持普通排列。 */
function ToolGroup({ liquid, children }: { liquid: boolean; children: React.ReactNode }) {
  return liquid ? <Glass className="toolbar-right">{children}</Glass> : <div className="toolbar-right">{children}</div>;
}
const byName = new Intl.Collator('zh-CN');

type Props = { state: AppState; favorites: boolean; search: string; appearance: Appearance; setAppearance: (patch: Partial<Appearance>) => void;
  merge: (value: Partial<AppState>) => void; setState: (state: AppState) => void; notify: (message: string, kind?: ToastKind, action?: ToastAction) => void;
  onEdit: (theme: Theme) => void; onHover: (image: string) => void; onAddDirectory: () => void; onShowBuilds: () => void; onCount: (count: number) => void };

export function LibraryPage({ state, favorites, search, appearance, setAppearance, merge, setState, notify, onEdit, onHover, onAddDirectory, onShowBuilds, onCount }: Props) {
  const [filter, setFilter] = useState('all'), [sort, setSort] = useState('recent'), [selected, setSelected] = useState(new Set<string>()), [selecting, setSelecting] = useState(false);
  const [refreshing, setRefreshing] = useState(false), [starting, setStarting] = useState(false);
  const [missingTheme, setMissingTheme] = useState<Theme | null>(null);
  const missingDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (missingTheme) missingDialog.current?.showModal(); }, [missingTheme]);
  const lastSelected = useRef('');
  const favoriteIds = useMemo(() => new Set(state.favorites), [state.favorites]);
  const available = useMemo(() => new Set(state.themes.filter(t => t.available).map(t => t.id)), [state.themes]);
  const collection = useMemo(() => favorites ? state.themes.filter(t => favoriteIds.has(t.id)) : state.themes,
    [state.themes, favorites, favoriteIds]);
  const counts = useMemo(() => {
    const result: Record<string, number> = { all: collection.length };
    for (const t of collection) {
      result[t.type] = (result[t.type] || 0) + 1;
      if (t.features?.time.length) result.timed = (result.timed || 0) + 1;
      if (t.features?.xray.length) result.xray = (result.xray || 0) + 1;
    }
    return result;
  }, [collection]);
  useEffect(() => {
    if (!state.analyzing && !counts[filter]) setFilter('all');
  }, [state.analyzing, counts, filter]);
  const ordered = useMemo(() => sort === 'name' ? [...collection].sort((a, b) => byName.compare(a.title, b.title)) : collection, [collection, sort]);
  const themes = useMemo(() => {
    const query = search.toLowerCase();
    if (filter === 'all' && !query) return ordered;
    return ordered.filter(t => (filter === 'all' || t.type === filter || (filter === 'timed' && t.features?.time.length) ||
      (filter === 'xray' && t.features?.xray.length)) && (!query || t.title.toLowerCase().includes(query)));
  }, [ordered, search, filter]);
  useEffect(() => onCount(themes.length), [themes.length, onCount]);
  const builds = useMemo(() => new Map(state.builds.filter(build => build.deviceId === state.settings.deviceId).map(build => [build.themeId, build])), [state.builds, state.settings.deviceId]);
  const allSelected = useMemo(() => themes.length > 0 && themes.every(t => selected.has(t.id)), [themes, selected]);
  const chosen = useMemo(() => [...selected].filter(id => available.has(id)), [selected, available]);
  async function refresh() { setRefreshing(true); try { setState(await window.yingchuang.refresh()); notify('壁纸库已刷新', 'info'); } catch (e) { notify((e as Error).message, 'error'); } finally { setRefreshing(false); } }
  async function convert() {
    if (!chosen.length || starting) return;
    setStarting(true);
    try { merge({ queue: await window.yingchuang.enqueue({ ids: chosen }) }); setSelected(new Set()); setSelecting(false); notify(`已开始转换 ${chosen.length} 张壁纸`, 'info', { label: '查看', run: onShowBuilds }); }
    catch (e) { notify((e as Error).message, 'error'); } finally { setStarting(false); }
  }
  async function applyTemplate(templateId: string) {
    const template = state.templates.find(t => t.id === templateId);
    if (!template || !chosen.length) return;
    try { await window.yingchuang.applyTemplate(chosen, templateId); notify(`已为 ${chosen.length} 张壁纸套用“${template.name}”`); } catch (e) { notify((e as Error).message, 'error'); }
  }
  const select = useCallback((id: string, shift: boolean) => {
    // 先捕获起点，避免延迟执行的状态更新读到这次点击的新位置。
    const start = shift ? themes.findIndex(t => t.id === lastSelected.current) : -1;
    lastSelected.current = id;
    setSelecting(true);
    setSelected(old => {
      const next = new Set(old);
      if (start !== -1) {
        const end = themes.findIndex(t => t.id === id);
        for (let i = Math.min(start, end); i <= Math.max(start, end); i++) next.add(themes[i].id);
      } else if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, [themes]);
  const favorite = useCallback(async (id: string) => {
    try { merge(await window.yingchuang.favorite(id)); }
    catch (e) { notify((e as Error).message, 'error'); }
  }, [merge, notify]);
  function selectAll() { setSelected(old => { const next = new Set(old); for (const theme of themes) { if (allSelected) next.delete(theme.id); else next.add(theme.id); } return next; }); setSelecting(!allSelected); }
  const open = useCallback((theme: Theme) => {
    if (theme.available) { onEdit(theme); return; }
    if (theme.missingFile) { setMissingTheme(theme); return; }
    notify(theme.reason || '这张壁纸暂时无法转换', 'info', theme.preset?.missing ? { label: '在 Steam 打开原壁纸', run: () => void window.yingchuang.openWorkshop(theme.preset!.base) } : undefined);
  }, [onEdit, notify]);
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (missingDialog.current?.open || document.querySelector('.modal-backdrop')) return;
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes((event.target as HTMLElement)?.tagName);
      if (typing) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') { event.preventDefault(); setSelected(new Set(themes.map(t => t.id))); setSelecting(true); }
      if (event.key === 'Escape') { setSelected(new Set()); setSelecting(false); }
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); void convert(); }
    }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [themes, selected, starting]);
  const deviceName = state.devices.find(d => d.id === state.settings.deviceId)?.name || '';
  const filterOptions = [['all', '全部'], ['scene', '场景'], ['video', '视频'], ['web', '网页'], ['application', '应用'], ['timed','随时间变化'], ['xray','X-ray']].filter(([key]) => key === 'all' || key === filter || counts[key])
    .map(([value, label]) => ({ value, label, count: counts[value] || 0, icon: ['all','timed','xray'].includes(value) ? undefined : <TypeIcon type={value} size={13}/> }));
  return <>
    <div className="library-toolbar"><Segmented label="壁纸类型" value={filter} onChange={setFilter} options={filterOptions}/>
      <ToolGroup liquid={appearance.material === 'liquid'}><button className={`text-button ${selecting ? 'is-selected' : ''}`} onClick={() => { setSelecting(!selecting); if (selecting) setSelected(new Set()); }}><CheckSquare2 size={15}/>{selecting ? '完成选择' : '多选'}</button>
        {selecting && <button className="text-button" onClick={selectAll}>{allSelected ? '取消全选' : '全选'}</button>}<span className="toolbar-divider"/>
        <button className="icon-button" title={appearance.density === 'compact' ? '大卡片' : '紧凑卡片'} aria-label={appearance.density === 'compact' ? '切换为大卡片' : '切换为紧凑卡片'} onClick={() => setAppearance({ density: appearance.density === 'compact' ? 'comfortable' : 'compact' })}>{appearance.density === 'compact' ? <LayoutGrid size={16}/> : <Grid3x3 size={16}/>}</button>
        <label className="sort-select"><Select aria-label="壁纸排序" value={sort} onChange={e => setSort(e.target.value)}><option value="recent">最近添加</option><option value="name">名称排序</option></Select></label>
        <button className="icon-button" title="刷新壁纸库" aria-label="刷新壁纸库" disabled={refreshing} onClick={() => void refresh()}><RefreshCw size={16} className={refreshing ? 'spin' : ''}/></button></ToolGroup></div>
    {themes.length ? <WallpaperGrid themes={themes} selected={selected} favorites={favoriteIds} builds={builds}
      compact={appearance.density === 'compact'} liquid={appearance.material === 'liquid'} resetKey={JSON.stringify([filter, sort, search])}
      selecting={selecting} deviceName={deviceName} open={open} select={select} favorite={favorite} onHover={onHover}/>
      : <div className="library-scroll"><div className="empty-state"><EmptyArt icon={search ? <Search size={30} strokeWidth={1.5}/> : favorites ? <Heart size={30} strokeWidth={1.5}/> : <Images size={30} strokeWidth={1.5}/>}/>
        <h2>{state.analyzing && (filter === 'timed' || filter === 'xray') ? '正在识别特效' : search ? '没有找到这张壁纸' : favorites ? '把喜欢的壁纸放在这里' : '添加你的壁纸库'}</h2><p>{search ? '换个名称试试' : favorites ? '点击封面上的爱心即可收藏' : '选择 Steam 或 Wallpaper Engine 目录'}</p>
        {!favorites && !search && <button className="button primary" onClick={onAddDirectory}><Plus size={16}/>添加目录</button>}</div></div>}
    {selected.size > 0 && <Glass className="selection-dock"><div className="selection-count"><span><CheckCheck size={17}/></span><b>已选 {selected.size} 张</b><button className="icon-button" aria-label="清空选择" onClick={() => { setSelected(new Set()); setSelecting(false); }}><X size={14}/></button></div>
      <div className="dock-actions"><label className="template-select"><LayoutTemplate size={16}/><Select aria-label="套用排版模板" value="" disabled={!chosen.length} onChange={e => void applyTemplate(e.target.value)}><option value="" disabled>套用排版</option>{state.templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></label>
        <button className="button primary" disabled={starting || !chosen.length} onClick={() => void convert()}>{starting ? <LoaderCircle size={16} className="spin"/> : <ArrowDownToLine size={16}/>}转换 {chosen.length} 张</button></div></Glass>}
    {missingTheme?.missingFile && <dialog ref={missingDialog} className="updater-overlay" aria-labelledby="missing-file-title" onClose={() => setMissingTheme(null)}>
      <Glass className="updater-dialog" refraction={false}>
        <header className="update-header"><div className="update-emblem"><Ban size={23}/></div><div><h2 id="missing-file-title">缺少文件</h2><p>{missingTheme.title}</p></div>
          <button className="icon-button" aria-label="关闭提示" onClick={() => missingDialog.current?.close()}><X size={18}/></button></header>
        <div className="update-body update-notes"><p>{missingTheme.missingFile.entries.join(' 或 ')}</p></div>
        <footer className="update-footer"><div className="update-actions update-actions-end">
          <button className="button secondary" onClick={() => void window.yingchuang.openWorkshop(missingTheme.preset?.base || missingTheme.missingFile!.workshopId)}>在创意工坊中打开</button>
          <button className="button primary" onClick={() => { missingDialog.current?.close(); void refresh(); }}>刷新壁纸库</button>
        </div></footer>
      </Glass>
    </dialog>}
  </>;
}
