"""把装饰图层写成带透明通道的背屏资源。"""
import math

import numpy as np
from PIL import Image, ImageColor, ImageDraw, ImageOps


def radial_mask(feather, size=512):
    """以半径为单位的羽化范围，中心和外圈均平滑过渡到零斜率。"""
    axis = (np.arange(size, dtype=np.float32) + .5) * (2 / size) - 1
    distance = np.hypot(axis[:, None], axis[None, :])
    t = np.clip((1 - distance) / feather, 0, 1)
    alpha = np.rint(255 * t * t * (3 - 2 * t)).astype(np.uint8)
    mask = Image.new("RGBA", (size, size), "white")
    mask.putalpha(Image.fromarray(alpha))
    return mask


def decoration_assets(stage, specs, config, hidden=()):
    unit = min(config["预览宽度"]/976, config["预览高度"]/596)
    result = []
    for index, spec in enumerate(specs):
        if spec["kind"] == "xray":
            size = (int(config["预览宽度"]), int(config["预览高度"]))
            path = f"assets/decoration_{index}.png"
            mask = f"assets/xray_mask_{index}.png"
            feather = max(.1, min(1., float(spec.get("feather", .7))))
            radial_mask(feather).save(stage/mask)
            item = {"mask": mask, "x": .5, "y": .5, "width": size[0]/unit, "height": size[1]/unit,
                    "touch": bool(spec.get("auto") or spec.get("touch")), "opacity": spec["opacity"],
                    "band": max(.05, min(.9, float(spec.get("band", .42))))}
            if spec.get("auto"):
                for slot, (image, placement) in enumerate(hidden):
                    asset = f"assets/xray_{index}_{slot}.png"
                    image.save(stage/asset)
                    result.append({**item, "asset":asset, "placement":placement})
            else:
                with Image.open(spec["file"]) as source:
                    picture = ImageOps.exif_transpose(source).convert("RGBA")
                    ImageOps.fit(picture, size, Image.Resampling.LANCZOS).save(stage/path, optimize=True)
                result.append({**item, "asset":path})
            continue
        w, h = (max(1, round(spec[key]*unit*2)) for key in ("width", "height"))
        kind = spec["kind"]
        color = (*ImageColor.getrgb(spec["color"]), 255)
        angle = math.radians(spec["angle"])
        dx, dy = math.cos(angle), math.sin(angle)
        weight = max(1, round(spec["thickness"]*unit*2))
        bitmap = Image.new("RGBA", (w, h))
        if kind == "png":
            with Image.open(spec["file"]) as source:
                picture = ImageOps.contain(source.convert("RGBA"), (w, h), Image.Resampling.LANCZOS)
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
