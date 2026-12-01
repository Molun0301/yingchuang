"""把装饰图层写成带透明通道的背屏资源。"""
import math

import numpy as np
from PIL import Image, ImageColor, ImageDraw


def decoration_assets(stage, specs, config):
    unit = min(config["预览宽度"]/976, config["预览高度"]/596)
    result = []
    for index, spec in enumerate(specs):
        w, h = (max(1, round(spec[key]*unit*2)) for key in ("width", "height"))
        kind = spec["kind"]
        color = (*ImageColor.getrgb(spec["color"]), 255)
        angle = math.radians(spec["angle"])
        dx, dy = math.cos(angle), math.sin(angle)
        weight = max(1, round(spec["thickness"]*unit*2))
        bitmap = Image.new("RGBA", (w, h))
        if kind == "png":
            with Image.open(spec["file"]) as source:
                picture = source.convert("RGBA")
                picture.thumbnail((w, h), Image.Resampling.LANCZOS)
            bitmap.alpha_composite(picture, ((w-picture.width)//2, (h-picture.height)//2))
        elif kind == "gradient":
            yy, xx = np.ogrid[0:h,0:w]
            span = abs(dx)*w + abs(dy)*h
            mix = np.clip(.5 + ((xx - (w-1)/2)*dx + (yy - (h-1)/2)*dy)/span, 0, 1)[...,None]
            end = np.asarray((*ImageColor.getrgb(spec["endColor"]), 255))
            bitmap = Image.fromarray(np.rint(np.asarray(color)*(1-mix) + end*mix).astype(np.uint8))
        else:
            draw = ImageDraw.Draw(bitmap)
            if kind == "circle":
                draw.ellipse((0,0,w-1,h-1), fill=color)
            elif kind == "border":
                draw.rectangle((0,0,w-1,h-1), outline=color, width=weight)
            else:
                cx, cy = (w-1)/2, (h-1)/2
                length = min(max(0,cx-weight/2)/max(abs(dx),1e-9), max(0,cy-weight/2)/max(abs(dy),1e-9))
                draw.line((cx-length*dx,cy-length*dy,cx+length*dx,cy+length*dy), fill=color, width=weight)
        path = f"assets/decoration_{index}.png"
        bitmap.resize((max(1,round(w/2)),max(1,round(h/2))), Image.Resampling.LANCZOS).save(stage/path, optimize=True)
        result.append({"asset":path, **{key:spec[key] for key in ("x","y","width","height","opacity")}})
    return result
