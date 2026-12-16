import type { Theme } from '../types';

// 以实际内容宽度排版。缺文件的行多留一行提示，滚到末尾时也能与滚动条对齐。
export function gridLayout(themes: Theme[], width: number, compact: boolean) {
  const gap = compact ? 16 : 22, rowGap = compact ? 18 : 26;
  const columns = Math.max(1, Math.floor((width + gap) / ((compact ? 172 : 232) + gap)));
  const cardWidth = (width - gap * (columns - 1)) / columns;
  const picture = Math.round(cardWidth / 1.6);
  const rowHeight = picture + 11 + (compact ? 18 : 20);
  const offsets: number[] = [];
  let height = 0;
  for (let i = 0; i < themes.length; i += columns) {
    offsets.push(height);
    let missing = false;
    for (let j = i; j < Math.min(i + columns, themes.length); j++) {
      if (themes[j].missingFile) missing = true;
    }
    height += rowHeight + (missing ? 22 : 0) + rowGap;
  }
  return { offsets, columns, cardWidth, picture, gap, height: Math.max(0, height - rowGap) };
}

export function gridRange(layout: ReturnType<typeof gridLayout>, top: number, viewport: number) {
  const { offsets, columns } = layout;
  function rowAt(y: number) {
    let low = 0, high = offsets.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (offsets[mid] <= y) low = mid + 1;
      else high = mid;
    }
    return Math.max(0, low - 1);
  }
  // 前后各预留两行，只有跨行时才需要更新卡片。
  return { start: Math.max(0, rowAt(top) - 2) * columns, end: (rowAt(top + viewport) + 3) * columns };
}
