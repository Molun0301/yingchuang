// 背屏组件的排布计算：编辑器画布与导出包的交互预览共用，Python 静态预览与背屏清单按同一算法实现。
(function (root) {
  /** 农历月序（含闰月，0 起）与日序（0 起），与背屏的 #month_lunar、#date_lunar 对应 */
  function lunar(date) {
    const parts = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'numeric', day: 'numeric' }).formatToParts(date);
    const month = parts.find(p => p.type === 'month').value, day = Number(parts.find(p => p.type === 'day').value);
    const leap = /闰|bis/.test(month) ? 1 : 0;
    return { lm: Number(month.replace(/\D/g, '')) - 1 + 12 * leap, ld: day - 1 };
  }

  /** 当前时刻的时钟字段与示例数据；samples 为字段名到示例值，lunar 可由调用方给出 */
  function values(date, samples, given = lunar(date)) {
    const result = { Y: date.getFullYear(), M: date.getMonth() + 1, D: date.getDate(), h: date.getHours(), m: date.getMinutes(), s: date.getSeconds(), w: date.getDay() };
    Object.assign(result, samples, given);
    return result;
  }

  function digitFile(row, value) { return row.digits[value]; }

  /** 按行语言显示组件示例，与字形生成使用同一份格式和字段选项。 */
  function widgetText(definitions, key, row, v) {
    const spec = definitions.widgets.find(widget => widget.key === key);
    if (key === 'week') return row.language === 'zh' ? '星期' + '日一二三四五六'[v.w]
      : ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'][v.w];
    if (key === 'text') return row.text ?? spec.sample;
    if (spec.core) return spec.sample;
    const mode = row.label === false ? 'bare' : 'format';
    const english = spec.lang && row.language === 'en';
    return spec[english ? mode + '_en' : mode].replace(/\{(\w+)(?:\.(\d))?(?::(\d))?\}/g, (_, key, dec, pad) => {
      const field = definitions.fields[key], raw = v[key];
      if (field.choices) {
        const choices = field[english ? 'choices_en' : 'choices'];
        return choices[Math.max(0, Math.min(choices.length - 1, Math.floor(raw)))];
      }
      const scale = 10 ** Number(dec || 0), units = Math.floor(Math.abs(raw) * scale + 0.5);
      return (field.neg && raw < 0 ? '-' : '') + String(Math.floor(units / scale)).padStart(Number(pad || 1), '0')
        + (dec ? '.' + String(units % scale).padStart(Number(dec), '0') : '');
    });
  }

  /**
   * 计算一行组件的图片排布。返回总宽 w 与各片段 {file,x,w}，x 为片段中心相对整行中心的偏移；
   * 单位为字形像素，调用方再乘以缩放。
   */
  function rowParts(row, v) {
    if (row.visual) {
      const { kind, assets, field, hands } = row.visual;
      const layout = file => ({file, x:0, w:row.w});
      if (kind === 'meter') return {w:row.w, parts:[layout(assets[Math.max(0,Math.min(100,Math.floor(v[field]+.5)))])]};
      const angles = {h:(v.h%12+v.m/60)*30, m:v.m*6, s:v.s*6};
      return {w:row.w, parts:[layout(assets[0]),...hands.map((hand,index)=>({...layout(assets[index+1]),rotation:angles[hand]}))]};
    }
    if (row.weekdays) return { w: row.w, parts: [{ file: row.weekdays[v.w], x: 0, w: row.w }] };
    if (!row.segments) {
      const hour = row.hourFormat === '12' ? (v.h % 12 || 12) : v.h;
      const fields = { ...v, h: hour };
      return { w: row.w, parts: row.pieces.map(part => ({
        file: part.asset || (part.digits || row.digits)[Math.floor(fields[part.digit[0]] / (10 ** Number(part.digit[1]))) % 10], x: part.x, w: part.w })) };
    }
    const parts = [];
    let x = 0;
    const put = (file, w) => { parts.push({ file, x: x + w / 2, w }); x += w; };
    for (const seg of row.segments) {
      if (seg.t === 's') put(seg.asset, seg.w);
      else if (seg.t === 'c') {
        const index = Math.max(0, Math.min(seg.assets.length - 1, Math.floor(v[seg.f])));
        put(seg.assets[index], seg.ws[index]);
      } else if (seg.t === 'n') {
        const raw = v[seg.f], scale = 10 ** seg.dec;
        const units = Math.floor(Math.abs(raw) * scale + 0.5), whole = Math.floor(units / scale);
        if (seg.neg && raw < 0) put(row.minus.asset, row.minus.w);
        const text = String(whole).padStart(seg.pad, '0');
        for (const ch of text) put(digitFile(row, Number(ch)), row.digitW);
        if (seg.dec) {
          put(row.dot.asset, row.dot.w);
          const fraction = String(units % scale).padStart(seg.dec, '0');
          for (const ch of fraction) put(digitFile(row, Number(ch)), row.digitW);
        }
      }
    }
    for (const part of parts) part.x -= x / 2;
    return { w: x, parts };
  }

  function isDay(cycle, minute) {
    if (!cycle) return false;
    const {day,night} = cycle;
    return day<night ? minute>=day && minute<night : minute>=day || minute<night;
  }

  function paintRow(ctx, images, row, layout, x, y, unit, day = false) {
    for (const [index, part] of layout.parts.entries()) {
      const file = day && !row.visual ? part.file.replace('assets/','assets/day_') : part.file;
      const source = row.pieces?.[index], image = images.get(file);
      if (!image) continue;
      const pad = source?.pad ?? row.pad ?? 0;
      const w = (part.w + 2*pad)*unit, h = ((source?.h ?? row.h) + 2*pad)*unit;
      if (part.rotation) {
        ctx.save();
        ctx.translate(x,y);
        ctx.rotate(part.rotation*Math.PI/180);
        ctx.drawImage(image,-w/2,-h/2,w,h);
        ctx.restore();
      } else ctx.drawImage(image, x + part.x*unit - w/2, y + (source?.y || 0)*unit - h/2, w, h);
    }
  }

  function paintPlates(ctx, specs, rows, unit) {
    for (const { members, plate } of specs) {
      if (!plate.enabled) continue;
      const boxes = rows.filter(box => members.includes(box.key));
      if (!boxes.length) continue;
      const padding = plate.padding * unit;
      const left = Math.min(...boxes.map(box => box.x)) - padding;
      const top = Math.min(...boxes.map(box => box.y)) - padding;
      const right = Math.max(...boxes.map(box => box.x + box.w)) + padding;
      const bottom = Math.max(...boxes.map(box => box.y + box.h)) + padding;
      ctx.save();
      ctx.fillStyle = plate.color;
      ctx.globalAlpha = plate.opacity;
      ctx.beginPath();
      ctx.roundRect(left, top, right - left, bottom - top, plate.radius * unit);
      ctx.fill();
      ctx.restore();
    }
  }

  // 每个预览画布复用一张透明缓冲，蒙版只影响当前图层。
  const maskBuffers = new WeakMap();
  function paintXray(ctx, image, mask, item, width, height, tilt, touch, frame) {
    const layer = item.placement;
    if (layer && (!touch || !frame || !mask)) return;
    if (!layer && ((item.touch && !touch) || !mask)) {
      ctx.drawImage(image,0,0,width,height);
      return;
    }
    const size = Math.min(height,width*item.band);
    const x = item.touch ? touch.x*width-size/2 : (width-size)*(1+Math.max(-1,Math.min(1,tilt)))/2;
    const y = item.touch ? touch.y*height-size/2 : (height-size)/2;
    let buffer = maskBuffers.get(ctx);
    if (!buffer) {
      buffer = ctx.canvas.ownerDocument.createElement('canvas');
      maskBuffers.set(ctx,buffer);
    }
    if (buffer.width !== width) buffer.width = width;
    if (buffer.height !== height) buffer.height = height;
    const surface = buffer.getContext('2d');
    surface.clearRect(0,0,width,height);
    surface.save();
    if (layer) {
      const w = layer.w*frame.scale, h = layer.h*frame.scale;
      surface.save();
      surface.translate(frame.left+layer.x*frame.scale+layer.motion*frame.dx,
                        frame.top+layer.y*frame.scale+layer.motion*frame.dy);
      surface.rotate(layer.rotation*Math.PI/180);
      surface.drawImage(image,-w/2,-h/2,w,h);
      surface.restore();
    } else surface.drawImage(image,0,0,width,height);
    surface.globalCompositeOperation = layer ? 'destination-in' : 'destination-out';
    surface.drawImage(mask,x,y,size,size);
    surface.restore();
    ctx.drawImage(buffer,0,0);
  }

  function paintDecorations(ctx, images, decorations, width, height, unit, tilt = 0, touch = null, frame = null) {
    for (const item of decorations) {
      const image = images.get(item.asset);
      if (!image) continue;
      const w = item.width*unit, h = item.height*unit;
      ctx.save();
      ctx.globalAlpha = item.opacity;
      if (item.band) {
        paintXray(ctx,image,images.get(item.mask),item,width,height,tilt,touch,frame);
      } else ctx.drawImage(image,item.x*width-w/2,item.y*height-h/2,w,h);
      ctx.restore();
    }
  }

  const api = { isDay, lunar, values, rowParts, widgetText, paintRow, paintPlates, paintDecorations };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.YingchuangWidgets = api;
})(globalThis);
