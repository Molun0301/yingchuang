const hex = (rgb: number[]) => '#' + rgb.map(value => Math.round(value).toString(16).padStart(2,'0')).join('');

export async function readPreviewColors(screen: HTMLElement, point?: {x:number; y:number}) {
  const box = screen.getBoundingClientRect();
  const rect = {x:Math.ceil(box.left), y:Math.ceil(box.top), width:Math.floor(box.right)-Math.ceil(box.left), height:Math.floor(box.bottom)-Math.ceil(box.top)};
  const image = new Image();
  image.src = await window.yingchuang.capturePreview(rect);
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = point ? 1 : 96;
  canvas.height = point ? 1 : Math.round(96*image.height/image.width);
  const ctx = canvas.getContext('2d')!;
  if (point) {
    const x = Math.min(image.width-1, Math.max(0, Math.round((point.x-rect.x)*image.width/rect.width)));
    const y = Math.min(image.height-1, Math.max(0, Math.round((point.y-rect.y)*image.height/rect.height)));
    ctx.drawImage(image,x,y,1,1,0,0,1,1);
  } else {
    // 跳过圆角外的界面像素。
    const padding = Math.min(image.width,image.height)*.05;
    ctx.drawImage(image,padding,padding,image.width-2*padding,image.height-2*padding,0,0,canvas.width,canvas.height);
  }
  const pixels = ctx.getImageData(0,0,canvas.width,canvas.height).data;
  if (point) return [hex(Array.from(pixels.slice(0,3)))];

  const buckets = new Map<number, {count:number; sum:number[]}>();
  for (let i=0; i<pixels.length; i+=4) {
    const rgb = [pixels[i],pixels[i+1],pixels[i+2]], key = (rgb[0]>>5)*64 + (rgb[1]>>5)*8 + (rgb[2]>>5);
    const bucket = buckets.get(key) ?? {count:0,sum:[0,0,0]};
    bucket.count++;
    rgb.forEach((value,channel) => bucket.sum[channel] += value);
    buckets.set(key,bucket);
  }
  const colors: number[][] = [];
  for (const {count,sum} of [...buckets.values()].sort((a,b)=>b.count-a.count)) {
    const rgb = sum.map(value=>value/count);
    if (colors.every(other=>Math.hypot(...rgb.map((value,channel)=>value-other[channel])) >= 40)) colors.push(rgb);
    if (colors.length===6) break;
  }
  return colors.map(hex);
}
