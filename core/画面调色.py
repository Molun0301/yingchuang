"""按与编辑器相同的 sRGB 矩阵处理导出图层和视频。"""
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageColor

PRESETS = json.loads(Path(__file__).with_name("组件.json").read_text(encoding="utf-8"))["gradePresets"]


def color_matrix(grade):
    if not grade:
        return None
    preset = PRESETS[grade["preset"]]
    light, contrast, saturation, warmth = (
        max(-100, min(100, grade[key] + preset[key]*grade["strength"]))/100
        for key in ("brightness", "contrast", "saturation", "warmth"))
    if not any((light, contrast, saturation, warmth)):
        return None
    gain = 1 + contrast*.4
    sat = 1 + saturation*.5 + min(0, saturation)*.5
    return [[*(gain*((1-sat)*weight + (sat if row == col else 0))
               for col, weight in enumerate((.2126,.7152,.0722))),
             (1-gain)*.5 + light*.35 + (1-row)*warmth*.18] for row in range(3)]


def grade_image(image, matrix):
    rgba = np.array(image.convert("RGBA"))
    values = np.asarray(matrix, dtype=np.float32)
    source = rgba[:, :, :3].astype(np.float32)
    rgba[:, :, :3] = np.stack([np.clip(np.rint(sum(source[:, :, i]*row[i] for i in range(3))+row[3]*255), 0, 255)
                               for row in values], axis=-1).astype(np.uint8)
    return Image.fromarray(rgba)


def grade_background(color, matrix):
    rgb = ImageColor.getrgb(color)
    return "#" + "".join(f"{max(0,min(255,round(sum(a*b for a,b in zip(row,rgb))+row[3]*255))):02x}" for row in matrix)


def video_filter(matrix):
    # 通道系数最多为 2。用浮点保留中间值，两次混合后再交给编码器截断。
    pairs = [f"{out}{channel}={gain/2:.8g}" for out, row in zip("rgb", matrix) for channel, gain in zip("rgba", row)]
    return ",format=gbrapf32le,colorchannelmixer=" + ":".join(pairs) + ",colorchannelmixer=rr=2:gg=2:bb=2"
