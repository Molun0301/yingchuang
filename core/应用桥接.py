"""桌面应用的壁纸读取、图层缓存、排版和转换入口。"""

from __future__ import annotations

from copy import deepcopy
from datetime import datetime
from functools import lru_cache
from hashlib import sha256
from io import BytesIO
import json
import math
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import struct
import sys
import tempfile
import time
import traceback

sys.path.insert(0, str(Path(__file__).resolve().parent))
from PIL import Image, ImageChops, ImageOps
from fontTools.ttLib import TTFont
import 背屏转换 as converter
import 背屏时钟 as clockwork
from 场景动效 import ASSET_ERRORS, SceneAssets, engine_file, effect_json, atlas_frames, build_motion_scene, effects_for, finish_frame, source_text, sprite_settings

if os.environ.get("YINGCHUANG_CORE"):
    converter.ROOT = Path(os.environ["YINGCHUANG_CORE"])

CACHE_VERSION = 15
ROLE_KEYS = dict(zip(clockwork.ROLES, ("week", "date", "time")))


def event(phase, progress):
    print(json.dumps({"event": "progress", "phase": phase, "progress": progress}, ensure_ascii=False), flush=True)


def digest(value):
    return sha256(json.dumps(value, sort_keys=True, ensure_ascii=False, default=str).encode()).hexdigest()[:28]


def atomic_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    staging = path.with_suffix(path.suffix + ".writing")
    staging.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False), encoding="utf-8")
    os.replace(staging, path)


def commit_cache(stage, destination, marker):
    try:os.rename(stage,destination)
    except OSError:
        if not (destination/marker).is_file():raise


def binding(value, properties):
    if isinstance(value, list):
        return [binding(item, properties) for item in value]
    if not isinstance(value, dict):
        return value
    user = value.get("user")
    if isinstance(user, str) and user in properties:
        return properties[user].get("value", value.get("value"))
    if isinstance(user, dict) and user.get("name") in properties:
        current = properties[user["name"]].get("value")
        return str(current) == str(user.get("condition"))
    return {key: binding(item, properties) for key, item in value.items()}


class EditablePackage:
    """原资源始终只读，编辑值只作用于工作进程中的资源视图。"""
    def __init__(self, original, properties, engine_roots):
        self.original = original
        self.path = original.path
        self.version = getattr(original, "version", "解包场景")
        self.properties = deepcopy(properties)
        self.engine_roots = [Path(p) for p in engine_roots]
        self.files = {}
        for key, prop in self.properties.items():
            if str(prop.get("type", "")).lower() not in {"file", "scenetexture"}:
                continue
            value = prop.get("value")
            if isinstance(value, str) and value and Path(value).is_file():
                name = "user/" + digest(value) + Path(value).suffix.lower()
                self.files[name] = Path(value)
                self.files["materials/" + name] = Path(value)
                prop["value"] = name

    def has(self, name):
        return name in self.files or self.original.has(name) or self.builtin(name) is not None

    def builtin(self, name):
        return engine_file(self.engine_roots, PurePosixPath(converter.safe_name(name)))

    def prefix(self, name, size):
        if name not in self.files and isinstance(self.original,converter.Package) and self.original.has(name):
            return self.original.read(name,limit=size)
        file=self.asset_file(name)
        if file is None:
            return None
        with file.open("rb") as stream:
            return stream.read(size)

    def asset_file(self, name):
        if name in self.files:return self.files[name]
        if self.original.has(name):
            return self.original.asset_path(name) if isinstance(self.original,converter.SceneFolder) else self.path
        return self.builtin(name)

    def read(self, name):
        if name in self.files:
            return self.files[name].read_bytes()
        if self.original.has(name):data = self.original.read(name)
        else:
            builtin=self.builtin(name)
            if builtin is None:raise converter.ConversionError("原壁纸与壁纸引擎均缺少资源："+name)
            data=builtin.read_bytes()
        if name.lower().endswith(".json"):
            try:
                return json.dumps(binding(json.loads(data), self.properties), ensure_ascii=False).encode()
            except (UnicodeError, json.JSONDecodeError):
                pass
        return data

    def json(self, name):
        return json.loads(self.read(name))


def loaded_scene(theme, project, source=None):
    pkg, source_project, scene, width, height, properties = source or converter.read_scene(Path(theme["source"]))
    properties = deepcopy(properties)
    for key, value in project.get("properties", {}).items():
        if key in properties:
            properties[key]["value"] = value
    view = EditablePackage(pkg, properties, theme.get("engineRoots", []))
    scene = binding(scene, view.properties)
    if isinstance(theme.get("resolvedScene"),dict):scene=deepcopy(theme["resolvedScene"])
    for obj in scene["objects"]:
        overrides = project.get("layers", {}).get(str(obj["id"]), {})
        for field in ("visible", "text", "alpha", "color", "fontsize"):
            if field in overrides:
                obj[field] = overrides[field]
        if overrides.get("font"):
            selected_font=overrides["font"]
            if selected_font.startswith("theme:"):obj["font"]=selected_font[6:]
            else:
                alias="user/"+digest(selected_font)+Path(selected_font).suffix
                view.files[alias]=Path(selected_font);obj["font"]=alias
        if "x" in overrides or "y" in overrides:
            origin = converter.vector(converter.value(obj.get("origin")), [width/2, height/2, 0])
            if "x" in overrides: origin[0] = float(overrides["x"]) * width
            if "y" in overrides: origin[1] = (1-float(overrides["y"])) * height
            obj["origin"] = " ".join(str(v) for v in origin)
        if "rotation" in overrides:
            obj["angles"] = "0 0 " + str(-float(overrides["rotation"]) * 3.141592653589793 / 180)
        if "scale" in overrides:
            scales = converter.vector(converter.value(obj.get("scale")), [1,1,1])
            obj["scale"] = " ".join(str(v*float(overrides["scale"])) for v in scales)
    return view, source_project, scene, width, height, view.properties


def font_name(data, fallback):
    try:
        with TTFont(BytesIO(data), fontNumber=0, lazy=True) as font:
            return font["name"].getDebugName(4) or font["name"].getDebugName(1) or fallback
    except Exception:
        return fallback


def raw_clock_ids(theme):
    """录制模式也要隐藏原壁纸的时钟文字层；透视场景不经正交检查直接读取图层。"""
    source = Path(theme["source"])
    pkg = converter.Package(source) if source.suffix.lower() == ".pkg" else converter.SceneFolder(source)
    name = source.name if isinstance(pkg, converter.SceneFolder) else "scene.json"
    return scene_clock_ids(pkg.json(name).get("objects", []))


def scene_clock_ids(objects):
    return [obj["id"] for obj in objects if isinstance(obj, dict) and "text" in obj
            and isinstance(converter.value(obj["text"], ""), str) and clockwork.clock_roles(obj, converter.value(obj["text"], ""))]


def adjustment_layer(obj, props):
    image = obj.get("image")
    if image == "models/util/solidlayer.json":
        return int(converter.property_value(obj.get("colorBlendMode"), props, 0)) != 0
    specs = effects_for(obj, props)
    return image in {"models/util/fullscreenlayer.json", "models/util/projectlayer.json", "models/util/composelayer.json"} and bool(specs) and not any(kind == "clouds" for kind, _ in specs)


def scene_features(theme, source=None):
    """库扫描只读场景描述、材质与着色器，不执行脚本，不解码贴图。"""
    pkg, _, scene, _, _, props = source or converter.read_scene(Path(theme["source"]))
    objects = scene["objects"]
    result = {"time": [], "xray": []}
    scenes = [obj for obj in objects if "text" not in obj]
    try:
        shader_ids = set(daytime_layers(EditablePackage(pkg, {}, theme.get("engineRoots", [])), scenes))
    except ASSET_ERRORS:
        shader_ids = set()

    def scripts(value):
        if isinstance(value, dict):
            for key, child in value.items():
                if key == "script" and isinstance(child, str):
                    yield re.sub(r"/\*.*?\*/|//[^\n]*", "", child, flags=re.S)
                else:
                    yield from scripts(child)
        elif isinstance(value, list):
            for child in value:
                yield from scripts(child)

    def hour(value):
        try:
            raw = str(value).strip()
            parts = re.fullmatch(r"(\d{1,2}):([0-5]\d)",raw)
            minute = int(parts[1])*60+int(parts[2]) if parts else round(float(raw)*60)
            return minute if 0 <= minute < 1440 else None
        except (ValueError, OverflowError):
            return None

    # 明确标为白天/夜晚开始时间的属性优先，可跟随用户改动。
    keys = {}
    for key, prop in props.items():
        if not isinstance(prop, dict) or prop.get("type") not in ("textinput","slider"):continue
        label = re.sub("<[^>]*>", "", str(prop.get("text", "")))
        for part, pattern in (("day", r"白天开始|日间开始|\bday\s*start"), ("night", r"夜晚开始|夜间开始|\bnight\s*start")):
            if key.lower() in (part+"time", part+"start") or re.search(pattern, label, re.I):
                keys[part] = key
    if len(keys)==2:
        times = {k:hour(props[v].get("value")) for k,v in keys.items()}
        if None not in times.values() and times["day"] != times["night"]:
            result["schedule"] = {**times, "keys":keys}

    for obj in scenes:
        info = {"id":str(obj["id"]), "name":str(obj.get("name") or obj["id"])[:80]}
        reason = "昼夜着色器" if obj["id"] in shader_ids else ""
        for script in scripts(obj):
            if re.search(r"\bengine\s*\.\s*timeOfDay\b|\.\s*get(?:UTC)?Hours\s*\(",script):
                reason = "图层读取系统时刻"
                break
        if reason:
            result["time"].append({**info, "reason":reason})
        for effect in obj.get("effects", []):
            path = str(effect.get("file","")).replace("\\","/").lower()
            name = Path(path).parent.name or Path(path).stem
            for entry in effect.get("passes") or []:
                slots = entry.get("textures") or []
                if name in ("xray","x-ray") and "image" in obj and len(slots)>1 and slots[1] and slots[1] not in ("util/white","util/white.tex"):
                    result["xray"].append({**info,"texture":str(converter.value(slots[1],"属性绑定"))[:120]})
                if not reason or name!="blend" or "schedule" in result:continue
                # 多张时段混合图只在白天图和最后时段可确定时推导切换时刻。
                phases = []
                for key, value in (entry.get("constantshadervalues") or {}).items():
                    match = re.fullmatch(r"multiply(\d*)",key,re.I)
                    if not match:continue
                    i = int(match[1] or 1)
                    code = "\n".join(scripts(value))
                    start = re.search(r"\bSTART_HOUR\s*=\s*([\d.]+)",code)
                    end = re.search(r"\bEND_HOUR\s*=\s*([\d.]+)",code)
                    if i<len(slots) and start and end and hour(start[1]) is not None and hour(end[1]) is not None:
                        phases.append((str(slots[i]),hour(start[1]),hour(end[1])))
                days = [start for label,start,_ in phases if re.search(r"白天|日间|\bday\b",label,re.I)]
                if len(days)==1 and phases:
                    night = max(end for _,_,end in phases)
                    if days[0]<night:result["schedule"]={"day":days[0],"night":night}
    if not result["time"]:result.pop("schedule",None)
    return result


def detect_features(theme, source=None):
    try:
        return scene_features(theme, source)
    except (ValueError, TypeError, OSError, KeyError, AttributeError, IndexError, RecursionError, struct.error):
        return {"unknown": True, "time": [], "xray": []}


def scan_features(themes, stream=False):
    result = {}
    last = time.monotonic()
    for theme in themes:
        result[theme["id"]] = detect_features(theme)
        if stream and time.monotonic() - last >= .25:
            print(json.dumps({"event": "progress", "features": result}, ensure_ascii=False), flush=True)
            result = {}
            last = time.monotonic()
    return result


def daytime_layers(pkg, objects):
    assets = SceneAssets(pkg, None, converter.decode_tex)
    def resource(name):
        return pkg.read(name) if pkg.has(name) else assets.builtin(name)
    @lru_cache(maxsize=256)
    def description(name):
        data = resource(name)
        return effect_json(data.decode("utf-8-sig")) if data is not None else {}
    @lru_cache(maxsize=256)
    def shaders(material):
        return [entry["shader"] for entry in description(material).get("passes", []) if entry.get("shader")]
    @lru_cache(maxsize=256)
    def uses_daytime(name):
        for suffix in (".frag", ".vert"):
            data = resource("shaders/" + name + suffix)
            if data is not None and b"g_Daytime" in data:
                return True
        return False

    result = []
    for obj in objects:
        names = []
        if isinstance(obj.get("image"), str):
            model = description(obj["image"])
            if model.get("material"):names.extend(shaders(model["material"]))
        for effect in obj.get("effects", []):
            if not effect.get("file"):continue
            for entry in description(effect["file"]).get("passes", []):
                if entry.get("material"):names.extend(shaders(entry["material"]))
        if any(uses_daytime(name) for name in names):result.append(obj["id"])
    return result


def recording_reason(theme):
    if theme["type"]=="application" and sys.platform!="win32":
        return "应用壁纸只能在 Windows 上录制"
    return "此类壁纸只能用录制模式导出。"


def error_message(exc):
    if isinstance(exc,converter.ConversionError):return str(exc)
    if isinstance(exc,FileNotFoundError):
        return f"找不到文件 {exc.filename}，可能已被移动或删除。"
    if isinstance(exc,PermissionError):
        return f"无法读写文件 {exc.filename}，请检查文件和目录的访问权限。"
    return f"处理壁纸时出错：{exc}" if str(exc) else "处理壁纸时出错，请检查壁纸文件和导出目录。"


def picture_texture(assets, model):
    material = assets.json(model)["material"]
    texture = assets.json(material)["passes"][0]["textures"][0]
    return material,texture


def picture_bitmap(assets, texture):
    if assets.is_atlas(texture):
        return atlas_frames(assets,texture,trim=False,first_only=True)[0]
    return assets.texture(texture,albedo=True)


def layer_box(assets, obj, state, width, height):
    if state is None or "particle" in obj:return None
    try:
        size = obj.get("size")
        if size is not None:
            size = converter.vector(size,[0,0])
        elif "text" in obj:
            size = [300,100]
        elif obj["image"]=="models/util/solidlayer.json":
            size = [256,256]
        else:
            _,texture = picture_texture(assets,obj["image"])
            if assets.is_video(texture):
                size = struct.unpack_from("<2i",assets.texture_bytes(texture),34)
            else:
                size = picture_bitmap(assets,texture).size
        a,b,c,d,x,y = state["matrix"]
        w,h = size[:2]
        if w<=0 or h<=0:return None
        rx,ry = (abs(a)*w+abs(b)*h)/2, (abs(c)*w+abs(d)*h)/2
        edges = ((x-rx)/width, 1-(y+ry)/height, (x+rx)/width, 1-(y-ry)/height)
        return [min(1,max(0,edge)) for edge in edges] if all(map(math.isfinite,edges)) else None
    except ASSET_ERRORS:
        return None


def layer_thumbnails(request):
    theme = request["theme"]
    thumbnails = {}
    if theme["type"]!="scene":return {"thumbnails":thumbnails}
    pkg,_,scene,sw,sh,props = loaded_scene(theme,request["project"])
    worlds = converter.world_transforms(scene["objects"],props,sw,sh,[],include_hidden=True)
    assets = SceneAssets(pkg,None,converter.decode_tex)
    ids = set(map(str,request["ids"])) if "ids" in request else None
    root = (Path(request["cacheRoot"])/"thumbs").resolve()
    root.mkdir(parents=True,exist_ok=True)

    def version(file):
        stat = file.stat()
        return [str(file),stat.st_mtime_ns,stat.st_size]

    source = version(pkg.path)
    for obj in scene["objects"]:
        identifier = str(obj["id"])
        state = worlds.get(obj["id"])
        if state is None or "particle" in obj or (ids is not None and identifier not in ids):continue
        try:
            model = obj.get("image")
            texture = None
            if "text" in obj:
                resources = [obj["font"]]
            elif model=="models/util/solidlayer.json":
                resources = []
            elif isinstance(model,str) and model:
                material,texture = picture_texture(assets,model)
                resources = [model,material,assets.texture_path(texture)]
            else:continue
            files = [pkg.asset_file(name) or assets.builtin_file(name) for name in resources]
            key = digest([source,identifier,obj,texture,state["color"],state["alpha"],
                          [version(file) for file in files if file is not None]])
            path = root/(key+".png")
            if not path.is_file():
                if "text" in obj:
                    size = converter.vector(obj.get("size"),[300,100])
                    image = source_text(assets,obj,size)
                    box = image.getbbox()
                    if box:image = image.crop(box)
                elif texture is None:
                    w,h = converter.vector(obj.get("size"),[256,256])[:2]
                    if min(w,h)<=0:continue
                    image = Image.new("RGBA",(max(1,round(96*w/max(w,h))),max(1,round(96*h/max(w,h)))),"white")
                elif assets.is_video(texture):continue
                else:image = picture_bitmap(assets,texture)
                scale = 96/max(image.size)
                image = image.resize(tuple(max(1,round(edge*scale)) for edge in image.size),Image.Resampling.LANCZOS)
                image = finish_frame(image,{"color":state["color"],"opacity":state["alpha"]})
                with tempfile.NamedTemporaryFile(dir=root, suffix=".png", delete=False) as stream:
                    temp = Path(stream.name)
                try:
                    image.save(temp)
                    os.replace(temp,path)
                finally:
                    temp.unlink(missing_ok=True)
            thumbnails[identifier] = str(path)
        except ASSET_ERRORS:
            continue
    return {"thumbnails":thumbnails}


def visible_property(obj):
    """场景对象的显示绑定到哪项壁纸设置，没有绑定时为 None"""
    user = obj["visible"].get("user") if isinstance(obj.get("visible"), dict) else None
    return user.get("name") if isinstance(user, dict) else user


def inspect_theme(request):
    theme = request["theme"]
    if theme["type"] != "scene":
        return {"hasClock": False, "fonts": [], "layers": [], "sourceSize": None, "clockLayerIds": [], "adjustLayerIds": [], "daytimeLayerIds": [],
                "renderable": theme["type"] in {"image", "video"}, "fontIssue": "",
                **({} if theme["type"] in {"image", "video"} else {"reason": recording_reason(theme)})}
    try:
        source = converter.read_scene(Path(theme["source"]))
        pkg, _, scene, width, height, props = loaded_scene(theme, request.get("project", {}), source)
    except (ValueError,OSError) as exc:
        try: clock_ids = raw_clock_ids(theme)
        except (ValueError, OSError, KeyError): clock_ids = []
        return {"hasClock": False, "fonts": [], "layers": [], "sourceSize": None, "renderable": False, "fontIssue": "",
                "reason": error_message(exc), "clockLayerIds": clock_ids, "adjustLayerIds": [], "daytimeLayerIds": []}
    worlds = converter.world_transforms(scene["objects"], props, width, height, [])
    bounds_states = converter.world_transforms(scene["objects"],props,width,height,[],include_hidden=True)
    assets = SceneAssets(pkg,None,converter.decode_tex)
    candidates, role_fonts = clockwork.theme_font_sources(scene["objects"], worlds, props)
    font_paths=set(candidates)
    for obj in scene["objects"]:
        name=clockwork.theme_value(obj.get("font"),props)
        if isinstance(name,str) and name.strip():font_paths.add(name)
    font_suffixes = {".otf", ".ttf", ".ttc"}
    if isinstance(pkg.original, converter.Package):
        font_paths.update(name for name in pkg.original.entries if Path(name).suffix.lower() in font_suffixes)
    else:
        font_paths.update(path.relative_to(pkg.original.path.parent).as_posix() for path in pkg.original.path.parent.rglob("*")
                          if path.suffix.lower() in font_suffixes)
    fonts = []
    for name in sorted(font_paths):
        try:
            if pkg.has(name): fonts.append(clockwork.font_option("theme:" + name, pkg.read(name)))
        except (ValueError, OSError, clockwork.TTLibError, KeyError): pass
    selected = clockwork.select_fonts(pkg, scene["objects"], worlds, props)
    has_clock = any(role_fonts.values())
    font_issue = "；".join(dict.fromkeys(record["提醒"] for _,record in selected.values() if record.get("提醒")))
    source_fonts = {ROLE_KEYS[role]: record["字体文件"] for role, (data, record) in selected.items() if data}
    source_colors = {ROLE_KEYS[role]: clockwork.ink_color({"文字颜色": "原主题"}, record) for role, (data, record) in selected.items() if data}
    _,_,original,_,_,original_props=source
    # 图层显示受哪项壁纸设置控制（如“时间选择”切换的时段图层）；按原始场景取，作品里的图层覆盖不影响
    controls = {str(obj["id"]): visible_property(obj) for obj in original["objects"]}
    layers = []
    for obj in scene["objects"]:
        if not any(k in obj for k in ("image", "text", "particle")): continue
        origin = converter.vector(converter.value(obj.get("origin")), [width/2, height/2, 0])
        raw_text = converter.value(obj.get("text"), "")
        color = clockwork.theme_color(obj, props)
        layers.append({"id": str(obj["id"]), "name": str(obj.get("name", obj["id"])),
                       "kind": "text" if "text" in obj else "particle" if "particle" in obj else "image",
                       "visible": worlds.get(obj["id"]) is not None,
                       "box": layer_box(assets,obj,bounds_states.get(obj["id"]),width,height),
                       "x": origin[0]/width, "y": 1-origin[1]/height,
                       "text": raw_text if isinstance(raw_text, str) else "", "color": color or "#ffffff",
                       "font":clockwork.theme_value(obj.get("font"),props),
                       "alpha": float(converter.value(obj.get("alpha"), 1)),
                       "fontsize": float(converter.value(obj.get("fontsize"), 32)),
                       "visibleProperty": controls.get(str(obj["id"]))})
    clock_ids=scene_clock_ids(original["objects"])
    # 用户先于后台索引打开壁纸时，只识别这一张，复用已打开的原始场景。
    features = {"detectedFeatures": detect_features(theme, source)} if request.get("detectFeatures") else {}
    return {**features, "hasClock": has_clock, "fonts": fonts, "sourceFonts": source_fonts, "sourceColors": source_colors,
            "fontIssue": font_issue, "layers": layers, "sourceSize": [width,height], "renderable": True, "clockLayerIds": clock_ids,
            "adjustLayerIds":[obj["id"] for obj in scene["objects"] if adjustment_layer(obj,props)],
            "daytimeLayerIds":daytime_layers(pkg,scene["objects"]),
            "scriptInput":{"scene":original,"properties":original_props,"width":width,"height":height,"clockLayerIds":clock_ids}}


def layer_plan(request, source=None):
    """
    逐层渲染的规划：所有可见图层逐个单独渲染，保留逐层感应。
    合成、投影、全屏层取下方已绘制的画面再处理：下方所有图层感应幅度相同时（如只处理背景的模糊层），
    两者渲染成一层（members）；其余调色层交由查色表测量处理。
    varying 为随时段变化的对象，不参与合成。
    """
    theme = request["theme"]
    source = source or converter.read_scene(Path(theme["source"]))
    pkg,_,scene,sw,sh,props = loaded_scene(theme,request.get("project",{}),source)
    worlds = converter.world_transforms(scene["objects"],props,sw,sh,[])
    assets = SceneAssets(pkg,None,converter.decode_tex)
    clock_ids = set(scene_clock_ids(source[2]["objects"]))
    varying = set(request.get("varying",[]))
    targets,hidden,unsupported,adjust,drawn = [],[],[],[],[]
    # 下方有背屏另行播放的视频时，渲染器取不到它的画面，不能合成。
    captured = True
    for obj in scene["objects"]:
        state = worlds.get(obj["id"])
        if state is None or state["alpha"]<=0:continue
        name = str(obj.get("name",obj["id"]))
        image = obj.get("image")
        if isinstance(image,str):
            specs = effects_for(obj,props)
            # 全屏、合成、投影层取下方已绘制的画面再处理，单独渲染只会得到不透明的空白。
            if image.startswith("models/util/") and image!="models/util/solidlayer.json":
                if not any(kind=="clouds" for kind,_ in specs):
                    effects = sorted({kind for kind,_ in specs if kind not in {"color_grading"}})
                    motion = min(2.,max(.2,1+state["depth"]*.45))
                    # 同深度的合成链整体采样，才能保留跨层模糊、折射和发光。已有独立调色、随机粒子、
                    # 时段切换或原生视频时保持拆分，避免把其它图层也固定在某一时刻。
                    if effects and captured and targets and not adjust and obj["id"] not in varying and all(
                            t["kind"]!="particle" and t["motion"]==motion and t["id"] not in varying for t in targets):
                        members=[member for target in targets for member in [*target.get("members",[]),target["id"]]]
                        name=targets[0]["name"] if len(targets)==1 else name
                        targets=[{"id":obj["id"],"name":name,"kind":"image","reason":"合成层","motion":motion,"members":members}]
                        drawn=[obj["id"]]
                        continue
                    if adjustment_layer(obj,props):
                        adjust.append((obj["id"],"compose"));continue
                    if effects:unsupported.append({"id":obj["id"],"name":name,"reason":"全屏后期效果 "+"、".join(effects)+" 无法逐层还原"})
                    hidden.append(obj["id"]);continue
                kind = "image"
            else:
                if adjustment_layer(obj,props):
                    adjust.append((obj["id"],"blend"));continue
                if image.startswith("models/util/") and any("audio_bars" in effect.get("file","").lower() for effect in obj.get("effects",[])):
                    continue
                if image!="models/util/solidlayer.json":
                    model = assets.json(image)
                    passes = assets.json(model["material"])["passes"]
                    # 视频图层由背屏视频元素播放；背屏视频没有透明通道，带抠色、透明度效果的视频改为逐层渲染。
                    if passes and passes[0].get("textures") and assets.is_video(passes[0]["textures"][0]) \
                            and not any(kind in {"colorkey","opacity"} for kind,_ in specs) \
                            and not (specs and request["project"].get("export",{}).get("quality")=="high"):
                        captured = False;drawn.append(obj["id"]);continue
                kind = "image"
        elif isinstance(obj.get("particle"),str) and obj["particle"]:
            descriptor = assets.json(obj["particle"])
            if any((point.get("flags",0) or 0)&1 for point in descriptor.get("controlpoint",[])):continue
            kind = "particle"
        elif "text" in obj and obj["id"] in clock_ids:
            hidden.append(obj["id"]);continue
        elif "text" in obj:
            kind = "text"
        else:
            continue
        # 与录制模式使用同一渲染器，默认画面一致；转换核心自己的近似渲染只在渲染器不可用时使用。
        targets.append({"id":obj["id"],"name":name,"kind":kind,"reason":"完整渲染","motion":min(2.,max(.2,1+state["depth"]*.45))})
        drawn.append(obj["id"])
    order={obj["id"]:index for index,obj in enumerate(scene["objects"])}
    return {"targets":targets,"hidden":hidden,"unsupported":unsupported,
            "adjust":[{"id":identifier,"kind":kind,"below":[target for target in drawn if order[target]<order[identifier]]} for identifier,kind in adjust]}


def config_for(project, device):
    c = deepcopy(converter.DEFAULTS)
    framing, motion = project["framing"], project.get("motion", {})
    widgets = {widget["key"]: widget for widget in project["widgets"]}
    rows = {}
    for key, spec in clockwork.WIDGETS.items():
        widget = widgets.get(key, {})
        defaults = {field:spec[field] for field in ("x","y","size","align")}
        defaults.update(label=True,language="en" if key=="week" else "zh",effect="none")
        art_defaults = clockwork.WIDGET_DATA["artDefaults"]
        defaults.update(art=art_defaults["art"], graphic=art_defaults["graphic"])
        if key == "time": defaults["clockDesign"] = art_defaults["clockDesign"]
        if key=="text":defaults["text"]=spec["sample"]
        rows[key] = {"visible":project["showWidgets"] and key in widgets,
                     **{field:widget.get(field,value) for field,value in defaults.items()}}
    time = widgets.get("time", {})
    c.update({"预览宽度": device["width"], "预览高度": device["height"], "画面缩放": framing["scale"],
              "横向取景": framing["x"], "纵向取景": framing["y"], "避让左侧比例": device.get("safeLeft",.3),
              "水平翻转": framing.get("flip",False), "镜头": deepcopy(device.get("camera")), "屏幕圆角": device.get("cornerRadius",0),
              "显示秒": rows["time"]["visible"] and time.get("seconds",False), "星期语言": "中文" if rows["week"]["language"]=="zh" else "英文",
              "时制": time.get("hourFormat","auto"), "机型": device["name"],
              "感应幅度": motion.get("amount",.02), "感应灵敏度": motion.get("sensitivity",4),
              "平滑系数": motion.get("smoothing",.16), "纵向感应比例": motion.get("vertical",.3),
              "帧率": motion.get("fps",30), "时钟排版": rows,
              "画面调色": project.get("grade", clockwork.WIDGET_DATA["artDefaults"]["grade"]),
              "组件底板组": project.get("plateGroups", []), "装饰图层": project.get("decorations", []),
              "视频音量": max(0,min(1,float(project.get("properties",{}).get("__videoVolume",0)))),
              "息屏时钟": project.get("export",{}).get("aon") is True,
              "视频循环": project.get("export",{}).get("videoLoop",True),
              "视频轻触": project.get("export",{}).get("videoTap","none"),
              "昼夜文字": project.get("textCycle") if project.get("textCycle",{}).get("enabled") else None,
              "时钟颜色": {key:widget.get("color","") for key,widget in widgets.items()},
              "导出画质": project.get("export",{}).get("quality","standard")})
    return c


def baked_version(record):
    if record.get("empty"):return ["empty"]
    item=(Path(record["dir"])/"frames.rgba.gz").stat()
    return [record["dir"],record["count"],record["width"],record["height"],record["fps"],record["bbox"],item.st_size,item.st_mtime_ns]


def graphic_key(theme, project, baked=None, time_variants=None, adjust=None, *, generated=()):
    source = Path(theme["source"])
    stat = source.stat()
    file_versions={}
    for definition in theme.get("properties",[]):
        if definition.get("type") not in {"file","scenetexture"}:continue
        value=project.get("properties",{}).get(definition["key"])
        if isinstance(value,str) and value:
            try:
                item=Path(value).stat();file_versions[definition["key"]]=[item.st_size,item.st_mtime_ns]
            except OSError:pass
    baked_versions={identifier:baked_version(record) for identifier,record in (baked or {}).items()}
    variants=None
    if time_variants:
        variants={"scenes":[digest(scene) for scene in time_variants["scenes"]],
                  "objects":{identifier:[{**variant,"baked":baked_version(variant["baked"]) if variant.get("baked") else None}
                                         for variant in records] for identifier,records in time_variants.get("objects",{}).items()},
                  "curves":{identifier:{**curve,"baked":baked_version(curve["baked"]) if curve.get("baked") else None}
                            for identifier,curve in time_variants.get("curves",{}).items()}}
    identity={"version": CACHE_VERSION, "path": str(source), "mtime": stat.st_mtime_ns, "size": stat.st_size,"files":file_versions,"baked":baked_versions,
                   "timeVariants":variants,
                   "properties": project.get("properties",{}), "layers": project.get("layers",{}),
                   "clock": project["showWidgets"], "engineRoots": theme.get("engineRoots",[]),"script":theme.get("scriptSignature")}
    if theme["type"] == "scene" and source.suffix.lower() != ".pkg":
        root = source.parent.resolve()
        versions = {}
        for folder, directories, names in os.walk(root):
            directory = Path(folder)
            directories[:] = [name for name in directories if directory/name not in generated]
            for name in names:
                asset = directory/name
                item = asset.lstat()
                versions[asset.relative_to(root).as_posix()] = [item.st_size, item.st_mtime_ns]
        identity["sceneFiles"] = versions
    if adjust:identity["adjust"]=adjust
    if theme["type"] in {"video","scene"}:
        identity["fps"]=project["motion"]["fps"]
    if theme["type"]=="video":
        identity.update(videoVersion=1,fps=project["motion"]["fps"])
        identity.pop("clock")
        identity["properties"]={k:v for k,v in project.get("properties",{}).items() if k!="__videoVolume"}
    return digest(identity)


def time_variant_scene(scene, worlds, properties, sw, sh, variants, baked, notes):
    # 先在原场景计算父子变换，再展开对象；渲染管线只会读取真正需要输出的状态。
    scenes=variants["scenes"]
    by_id=[{obj["id"]:obj for obj in item["objects"]} for item in scenes]
    transforms=[converter.world_transforms(item["objects"],properties,sw,sh,notes) for item in scenes]
    objects=[];worlds=dict(worlds)
    records=variants.get("objects",{})
    curves=variants.get("curves",{})
    baked={identifier:record for identifier,record in baked.items() if identifier not in records and identifier not in curves}
    for obj in scene["objects"]:
        identifier=str(obj["id"])
        if identifier in curves:
            curve=curves[identifier]
            state=transforms[curve["scene"]][obj["id"]]
            if state is None or state["alpha"]<=0:continue
            current=deepcopy(by_id[curve["scene"]][obj["id"]])
            parent=transforms[curve["scene"]].get(current.get("parent"))
            reference={field:converter.vector(converter.property_value(current.get(field),properties),default)
                       for field,default in (("origin",[0,0,0] if parent else [sw/2,sh/2,0]),("scale",[1,1,1]),("angles",[0,0,0]))}
            current["_curve"]={key:deepcopy(curve[key]) for key in ("alpha","origin","scale","angles") if key in curve}
            current["_curve"]["reference"]={**reference,"matrix":state["matrix"],"parent":parent["matrix"] if parent else (1,0,0,1,0,0),"height":sh}
            current["_adjust"]=curve.get("adjust",[])
            objects.append(current);worlds[obj["id"]]=state
            if curve.get("baked"):baked[identifier]=curve["baked"]
            continue
        if identifier not in records:
            objects.append(obj)
            continue
        for index,variant in enumerate(records[identifier]):
            state=transforms[variant["scene"]][obj["id"]]
            if state is None or state["alpha"]<=0:continue
            current=deepcopy(by_id[variant["scene"]][obj["id"]])
            current.update(id=f"{identifier}_t{index}",_time=deepcopy(variant["alpha"]),_time_index=index)
            current["_adjust"]=variant.get("adjust",[])
            objects.append(current);worlds[current["id"]]=state
            if variant.get("baked"):baked[current["id"]]=variant["baked"]
    return {**scene,"objects":objects},worlds,baked


def prepare_graphics(request, fast=False):
    theme, project = request["theme"], request["project"]
    baked=request.get("baked",{})
    time_variants=None if fast else request.get("timeVariants")
    adjust=request.get("adjust")
    key=graphic_key(theme,project,baked,time_variants,adjust,
                    generated=(Path(request["cacheRoot"]).resolve(),Path(request["scratchRoot"]).resolve()))
    root = Path(request["cacheRoot"])/"scenes"/key
    if fast and not (root/"场景.json").is_file():root=Path(request["cacheRoot"])/"previews"/key
    saved = root/"场景.json"
    if saved.is_file(): return root, json.loads(saved.read_text(encoding="utf-8"))
    root.parent.mkdir(parents=True, exist_ok=True)
    event("解析壁纸", 8)
    with tempfile.TemporaryDirectory(prefix="scene-", dir=request["scratchRoot"]) as scratch:
        stage = Path(scratch)/"data"
        (stage/"assets").mkdir(parents=True)
        config = config_for(project,request["device"])
        if fast:config["纹理最长边"]=1280
        notes, details, background = [], {}, "#061633"
        if theme["type"] == "scene":
            data = loaded_scene(theme,project)
            pkg,source_project,scene,sw,sh,props = data
            background = converter.scene_background(scene)
            worlds = converter.world_transforms(scene["objects"],props,sw,sh,notes)
            if time_variants:
                scene,worlds,baked=time_variant_scene(scene,worlds,props,sw,sh,time_variants,baked,notes)
            if adjust:
                hidden={str(identifier) for identifier in adjust.get("hidden",[])}
                applied={key.rsplit("@",1)[0] for key in adjust.get("luts",{})}
                for obj in scene["objects"]:
                    keys=adjust.get("layers",{}).get(str(obj["id"]),obj.get("_adjust",[]))
                    obj["_luts"]=[adjust["luts"][key] for key in keys]
                    original_id=str(obj["id"]).split("_t",1)[0]
                    if original_id in hidden:
                        worlds[obj["id"]]=None
                        notes.append(f"{obj.get('name',original_id)} · 位置相关调色层已隐藏。")
                    elif adjust.get("luts") and adjustment_layer(obj,props) and original_id in applied:
                        worlds[obj["id"]]=None
                        notes.append(f"{obj.get('name',original_id)} · 调色已通过查色表套用。")
            for obj in scene["objects"]:
                if "text" not in obj:continue
                raw = converter.value(obj.get("text"), "")
                if isinstance(raw,str) and clockwork.clock_roles(obj,raw): worlds[obj["id"]] = None
            media_root=Path(request["cacheRoot"])/"media"/digest([theme["source"],Path(theme["source"]).stat().st_mtime_ns])
            # 已烘焙的图层不再解码原材质；纯烘焙场景也可直接进入动效管线。
            native_objects=[obj for obj in scene["objects"] if str(obj["id"]) not in baked and (worlds.get(obj["id"]) or {}).get("alpha",0)>0
                            and isinstance(obj.get("image"),str) and obj["image"]
                            and (not obj["image"].startswith("models/util/") or obj["image"]=="models/util/solidlayer.json"
                                 and not any("audio_bars" in effect.get("file","").lower() for effect in obj.get("effects",[])))]
            if native_objects:
                native_data=(pkg,source_project,{**scene,"objects":native_objects},sw,sh,props)
                _,_,layers,layer_notes,name = converter.scene_layers(Path(theme["source"]),config,native_data,worlds,stage,media_root,fast)
                notes.extend(layer_notes)
            else:layers,name=[],source_project.get("title",Path(theme["source"]).parent.name)
            event("读取图层" if fast else "生成场景动效", 22)
            layers,restored,details = build_motion_scene(pkg,scene,props,layers,worlds,stage,converter.decode_tex,converter.layer_geometry,notes,fast=fast,fps=project["motion"]["fps"],baked=baked)
            timed_objects=time_variants.get("objects",{}) if time_variants else {}
            details["时段变化"]={"对象数":len(timed_objects),"变体数":sum(len(records) for records in timed_objects.values())}
            if time_variants and time_variants.get("curves"):
                details["时段变化"]["曲线数"]=len(time_variants["curves"])
            if any(timed_objects.values()) or time_variants and time_variants.get("curves"):restored.append("随时段变化")
            script_result=theme.get("scriptResult",{})
            if script_result.get("evaluated"):
                restored.append("脚本属性初始状态")
                notes.append("原场景脚本按当前设置解析初始状态；脚本事件与持续运行逻辑未迁移。")
            if script_result.get("errors"):
                notes.append(f"{len(script_result['errors'])} 处脚本未能解析，保留原值。")
                details["脚本兼容记录"]=script_result["errors"]
        elif theme["type"] == "image":
            sw,sh,layers,restored = converter.picture_layers(Path(theme["source"]),stage,config)
            name = theme["title"]
        elif theme["type"] == "video":
            from 视频处理 import metadata,poster,encode
            if fast:
                info=metadata(theme["source"]);original=info
                video_source=theme["source"]
            else:
                original=encode(theme["source"],stage/"assets/wallpaper.mp4",project["motion"]["fps"],project.get("properties",{}).get("__videoSpeed",1),event)
                info=metadata(stage/"assets/wallpaper.mp4");video_source=stage/"assets/wallpaper.mp4"
            sw,sh=info["source_size"]
            poster(video_source,stage/"assets/poster.jpg")
            layers=[{"id":"video","asset":"assets/poster.jpg",**({"videoSource":str(video_source)} if fast else {"video":"assets/wallpaper.mp4"}),"x":sw/2,"y":sh/2,"w":sw,"h":sh,"rotation":0,"motion":1}]
            restored=["视频播放"]
            details={"原视频尺寸":original.get("source_size"),"输出视频尺寸":[sw,sh],"时长":info.get("duration"),"帧率":info.get("fps")}
        else:
            raise converter.ConversionError(recording_reason(theme))
        clean = [{k:v for k,v in layer.items() if k not in {"image","native_size","atlas","puppet","_luts"}} for layer in layers]
        if not clean: raise converter.ConversionError("壁纸中没有可输出的画面图层。")
        payload = {"width":sw,"height":sh,"title":theme["title"],"layers":clean,"restored":restored,"notes":list(dict.fromkeys(notes)),"details":details,"progressive":fast and theme["type"]!="image","background":background}
        atomic_json(stage/"场景.json",payload)
        commit_cache(stage,root,"场景.json")
    return root,payload


def flat_scene(theme):
    try:
        converter.read_scene(Path(theme["source"]))
        return True
    except ValueError:
        return False


def selected_clock_fonts(theme,project):
    explicit = {widget["key"]:widget.get("font") for widget in project["widgets"]}
    if theme["type"] == "scene" and flat_scene(theme):
        pkg,_,scene,sw,sh,props = loaded_scene(theme,project)
        worlds = converter.world_transforms(scene["objects"],props,sw,sh,[])
        visible_ids=converter.visible_objects(scene["objects"],props)
        for obj in scene["objects"]:
            identifier=obj["id"]
            if identifier in visible_ids and worlds.get(identifier) is None:
                text=converter.value(obj.get("text"))
                if isinstance(text,str) and clockwork.clock_roles(obj,text[:512]):worlds[identifier]={"alpha":1}
        original_theme={k:v for k,v in theme.items() if k not in {"resolvedScene","scriptResult"}}
        _,_,original_scene,ow,oh,original_props = loaded_scene(original_theme,{})
        original_worlds=converter.world_transforms(original_scene["objects"],original_props,ow,oh,[])
        _,original_roles=clockwork.theme_font_sources(original_scene["objects"],original_worlds,original_props)
        _,current_roles=clockwork.theme_font_sources(scene["objects"],worlds,props)
        clock_ids={entry["编号"] for role,fonts in original_roles.items() if not current_roles[role] for entries in fonts.values() for entry in entries}
        for identifier in clock_ids:
            if worlds.get(identifier) is None:worlds[identifier]={"alpha":1}
        selected = clockwork.select_fonts(pkg,scene["objects"],worlds,props)
    else:
        pkg, selected = None, clockwork.select_fonts(None,[],{},{})
    for key in clockwork.WIDGETS:
        role = next((role for role,value in ROLE_KEYS.items() if value==key),key)
        choice = explicit.get(key,"")
        if not choice:continue
        old = {k:v for k,v in selected.get(role,(None,{}))[1].items() if k!="提醒"}
        record = {**old,"字体文件":choice,"选取规则":"用户明确指定"}
        try:
            data = pkg.read(choice[6:]) if choice.startswith("theme:") and pkg is not None else clockwork.read_font_data(Path(choice))
            selected[role] = (data,record)
        except (ValueError,OSError):
            selected[role] = (None,{**record,"提醒":f"无法读取{clockwork.WIDGETS[key]['name']}字体 {Path(choice).name}"})
    return selected


def xray_layers(theme, project, config):
    """只读取已启用的 X-ray 混合纹理。光斑、透明度蒙版和普通图层不能充当隐藏图。"""
    pkg, _, scene, sw, sh, props = loaded_scene(theme, project)
    objects = scene["objects"]
    worlds = converter.world_transforms(objects, props, sw, sh, [])
    assets = SceneAssets(pkg, None, converter.decode_tex)
    matches = []
    for obj in objects:
        state = worlds.get(obj["id"])
        if not state or "image" not in obj or state["alpha"] <= 0:
            continue
        for name, spec in effects_for(obj, props):
            if name not in ("xray", "x-ray"):
                continue
            textures = spec["textures"]
            if len(textures) < 2 or not textures[1] or textures[1] in ("util/white", "util/white.tex"):
                continue
            try:
                texture = textures[1]
                ref = re.fullmatch(r"_rt_imageLayerComposite_(\d+)(?:_.*)?", texture, re.I)
                if ref:
                    target = next((item for item in objects if str(item["id"]) == ref[1]), {})
                    _, texture = picture_texture(assets, target["image"])
                if assets.is_video(texture):
                    raise ValueError("视频混合纹理暂不支持")
                image = picture_bitmap(assets, texture).convert("RGBA")
                size = converter.vector(obj.get("size"), [])
                if len(size) < 2:
                    _, base = picture_texture(assets, obj["image"])
                    size = picture_bitmap(assets, base).size
                box = converter.layer_geometry(state, size, sh)
                image.thumbnail((int(config["纹理最长边"]),)*2, Image.Resampling.LANCZOS)
                if len(textures) > 3 and textures[3] and int(spec["combos"].get("OPACITYMASK", 1)):
                    mask = picture_bitmap(assets, textures[3]).getchannel("R").resize(image.size)
                    image.putalpha(ImageChops.multiply(image.getchannel("A"), mask))
                box["opacity"] *= max(0, min(1, float(spec["values"].get("multiply", 1))))
                image = finish_frame(image, box)
                if config["水平翻转"]:
                    box["x"], box["rotation"] = sw - box["x"], -box["rotation"]
                    image = ImageOps.mirror(image)
                placement = {key:box[key] for key in ("x","y","w","h","motion","rotation")}
                matches.append((image, placement))
            except ASSET_ERRORS as exc:
                raise converter.ConversionError(f"无法读取 X-ray 隐藏图层（{obj['id']}） · {exc}") from exc
    if not matches:
        raise converter.ConversionError("当前可见图层中没有可读取的标准 X-ray 混合纹理。请检查原壁纸的特效开关。")
    return matches


def prepare_clock(request,config):
    theme,project = request["theme"],request["project"]
    show_widgets = project["showWidgets"]
    decorations = config["装饰图层"]
    if not show_widgets and not decorations: return None,None
    selected = selected_clock_fonts(theme,project) if show_widgets else {}
    auto_format = config["时制"]=="auto"
    if auto_format:config["时制"]="24"
    if theme["type"]=="scene" and flat_scene(theme):
        _,_,scene,_,_,props=loaded_scene(theme,project)
        visible_ids=converter.visible_objects(scene["objects"],props)
        candidates={key:[] for key in ROLE_KEYS.values()}
        for obj in scene["objects"]:
            if "text" not in obj:continue
            raw=converter.value(obj.get("text"),"")
            if not isinstance(raw,str):continue
            for role in clockwork.clock_roles(obj,raw):candidates[ROLE_KEYS[role]].append((obj,raw))
        for key,entries in candidates.items():
            if entries:
                active=[(obj,text) for obj,text in entries if obj["id"] in visible_ids and text.strip()]
                config["时钟排版"][key]["sourceVisible"]=bool(active)
                config["时钟排版"][key]["visible"]=config["时钟排版"][key]["visible"] and bool(active)
                if key=="time" and auto_format and active:
                    source_format=theme.get("scriptResult",{}).get("clockFormats",{}).get(str(active[0][0]["id"]))
                    visible_text=active[0][1]
                    hour_match=re.search(r'(?<!\d)(\d{1,2})[:：]\d{2}',visible_text)
                    if source_format:config["时制"]=source_format
                    elif hour_match and datetime.now().hour>12 and int(hour_match[1])==datetime.now().hour%12:config["时制"]="12"
                    elif re.search(r'\b[AP]M\b',visible_text,re.I):config["时制"]="12"
                    else:config["时制"]="24"
    if request.get("operation") == "save-style-font":
        data = {}
        def save_font(key, used, face, color):
            if key != request["widgetKey"]: return
            Path(request["outputFont"]).write_bytes(used)
            data.update(face=face, color=color)
        with tempfile.TemporaryDirectory(prefix="style-", dir=request["scratchRoot"]) as temp:
            stage = Path(temp)
            (stage/"assets").mkdir()
            clockwork.build_clock(stage, config, selected, on_font=save_font)
        if not data: raise converter.ConversionError("没有可保存的组件字体。")
        return data
    automatic = any(item.get("kind") == "xray" and item.get("auto") for item in decorations)
    scene_key = None
    if automatic:
        if theme["type"] != "scene" or request.get("recording") or project.get("export", {}).get("mode") == "record":
            raise converter.ConversionError("自动 X-ray 需要使用场景壁纸的图层模式。")
        scene_key = graphic_key(theme, project, generated=(Path(request["cacheRoot"]).resolve(), Path(request["scratchRoot"]).resolve()))
    key = digest({"version":CACHE_VERSION,"xrayMask":1,"scene":scene_key,"showWidgets":show_widgets,"font":{k:sha256(x[0]).hexdigest() if x[0] else None for k,x in selected.items()},
                  "sources":[x[1] for x in selected.values()],"config":{k:v for k,v in config.items() if k!="组件示例"}})
    root = Path(request["cacheRoot"])/"clocks"/key
    file = root/"字形.json"
    if file.is_file(): return root,json.loads(file.read_text(encoding="utf-8"))
    root.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="clock-",dir=request["scratchRoot"]) as temp:
        stage=Path(temp)/"data"; (stage/"assets").mkdir(parents=True)
        clock = clockwork.build_clock(stage,config,selected) if show_widgets else {
            "rows":[], "assets":[], "fonts":{}, "height":1, "half_width":176, "margin":12}
        if decorations:
            from 装饰图层 import decoration_assets
            clock["decorations"] = decoration_assets(stage, decorations, config,
                                                    xray_layers(theme, project, config) if automatic else [])
            clock["assets"].extend(dict.fromkeys(item[key] for item in clock["decorations"]
                                                for key in ("asset", "mask") if key in item))
        atomic_json(stage/"字形.json",clock)
        commit_cache(stage,root,"字形.json")
    return root,clock


def prepare_recording(request):
    """录制模式的结果作为整幅视频图层；取景已在录制时完成，感应时整幅位移。"""
    from 视频处理 import poster
    recording = request["recording"]
    root = Path(request["scratchRoot"])/"recorded"
    (root/"assets").mkdir(parents=True, exist_ok=True)
    shutil.copy2(recording["path"], root/"assets/wallpaper.mp4")
    poster(root/"assets/wallpaper.mp4", root/"assets/poster.jpg")
    sw, sh = recording["width"], recording["height"]
    layers = [{"id":"video","asset":"assets/poster.jpg","video":"assets/wallpaper.mp4","x":sw/2,"y":sh/2,"w":sw,"h":sh,"rotation":0,"motion":1}]
    notes = ["录制画面按录制时长循环播放；音频响应、鼠标交互和持续变化的脚本按录制时段固定。"]
    details = {"渲染方式":"录制模式","录制尺寸":[sw,sh],"帧率":recording["fps"],"时长":recording["duration"],"循环过渡":recording.get("fade",0)}
    return root, {"width":sw,"height":sh,"title":request["theme"]["title"],"layers":layers,"restored":["录制模式"],"notes":notes,"details":details}


def prepare(request, fast=False):
    recorded = bool(request.get("recording"))
    root,payload = prepare_recording(request) if recorded else prepare_graphics(request,fast=fast)
    event("更新排版",94 if recorded or request["theme"]["type"]=="video" else 85)
    config = config_for(request["project"],request["device"])
    if recorded:config.update({"画面缩放":1,"横向取景":.5,"纵向取景":.5,"水平翻转":False})
    try:clock_root,clock = prepare_clock(request,config)
    except ValueError as exc:
        if request.get("operation")=="export":raise
        clock_root,clock=None,None
        payload={**payload,"clockError":error_message(exc)}
    config["组件示例"]={**{key:field["sample"] for key,field in clockwork.FIELDS.items() if "sample" in field},**request.get("widgetSamples",{})}
    result={**payload,"config":config,"clock":clock,"assetRoot":str(root),"clockRoot":str(clock_root) if clock_root else None}
    if request["theme"]["type"]=="video":
        result["videoSpeed"]=1 if payload.get("progressive") else request["project"].get("properties",{}).get("__videoSpeed",1)
    return result


def export(request):
    payload = prepare(request)
    folder, output = Path(request["buildDirectory"]), Path(request["outputFile"])
    folder.parent.mkdir(parents=True,exist_ok=True)
    output.parent.mkdir(parents=True,exist_ok=True)
    writing = output.with_name(output.name+".writing")
    device = request["device"]["name"]
    project = request["project"]
    with tempfile.TemporaryDirectory(prefix="render-",dir=request["exportStagingRoot"]) as temp:
        stage = Path(temp)/"成品";stage.mkdir()
        shutil.copytree(Path(payload["assetRoot"])/"assets",stage/"assets")
        if payload["clockRoot"]:
            for file in (Path(payload["clockRoot"])/"assets").iterdir():shutil.copy2(file,stage/"assets"/file.name)
        layers = deepcopy(payload["layers"])
        mirror = mirror_layers(stage,layers,payload["width"]) if payload["config"]["水平翻转"] else set()
        # 按背屏实际显示尺寸裁切与缩小贴图、视频，2K/4K 素材超出的像素在背屏上不可见。
        event("压缩资源",90)
        from 画质压缩 import fit_layers
        compression = fit_layers(stage,layers,payload["config"],payload["width"],payload["height"],mirror)
        from 画面调色 import color_matrix, grade_background
        matrix = color_matrix(payload["config"]["画面调色"])
        background = payload.get("background", "#061633")
        if matrix is not None: background = grade_background(background, matrix)
        event("生成背屏包",94)
        for layer in layers:
            with Image.open(stage/layer["asset"]) as im:layer["image"] = im.convert("RGBA")
        try:
            package,report = converter.write_product(stage,payload["width"],payload["height"],layers,payload["config"],
                request["theme"]["title"],payload["restored"],payload["notes"],payload["details"],request["theme"]["type"],
                payload["clock"],background,package=writing)
            report["未迁移及注意事项"]=list(dict.fromkeys([*report["未迁移及注意事项"],*request.get("notes",[])]))
            report.update({"目标":device,"输出尺寸":[request["device"]["width"],request["device"]["height"]],
                           "壁纸设置":project.get("properties",{}),"排版":{key:project[key] for key in ("framing","showWidgets","widgets")}})
            report["效果详情"]["导出压缩"]={**compression,"画质":payload["config"]["导出画质"]}
            atomic_json(stage/"转换报告.json",report)
            result={"path":str(output),"folder":str(folder),"size":package.stat().st_size,
                    "notes":len(report["未迁移及注意事项"]),"preview":str(folder/"preview.jpg")}
            os.replace(stage,folder)
            try:os.replace(writing,output)
            except OSError:
                os.replace(folder,stage)
                raise
        finally:
            writing.unlink(missing_ok=True)
        atomic_json(Path(request["scratchRoot"])/"job-result.json",result)
    return result


def mirror_layers(stage,layers,width):
    """镜像图层资源和场景坐标；倾斜序列交换内容，保留清单里的文件引用。"""
    files, sequences, videos = set(), set(), set()
    for layer in layers:
        layer["x"]=width-layer["x"];layer["rotation"]=-layer["rotation"]
        for field in ("dx","rot"):
            if field in layer.get("curve",{}):layer["curve"][field]=[[minute,-value] for minute,value in layer["curve"][field]]
        if "travel" in layer:layer["travel"]=[[t,-x,y] for t,x,y in layer["travel"]]
        sequence=layer.get("sequence",{})
        files.update([layer["asset"],*sequence.get("frames",[])])
        if sequence.get("mode")=="tilt":sequences.add(tuple(sequence["frames"]))
        if layer.get("video"):videos.add(layer["video"])
    for file in sorted(files):
        with Image.open(stage/file) as image:
            kind=image.format;mirrored=image.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        options={"quality":95,"subsampling":0} if kind=="JPEG" else {"lossless":True} if kind=="WEBP" else {}
        mirrored.save(stage/file,format=kind,**options)
    for frames in sorted(sequences):
        for first,last in zip(frames[:len(frames)//2],reversed(frames)):
            a,b=(stage/first).read_bytes(),(stage/last).read_bytes()
            (stage/first).write_bytes(b);(stage/last).write_bytes(a)
    return videos


def list_fonts(folder=None):
    paths = (Path(folder).iterdir() if folder else
             (file for root in clockwork.system_font_dirs() for file in root.rglob("*")))
    fonts, seen = [], set()
    for path in paths:
        if path.suffix.lower() not in {".ttf", ".otf", ".ttc"} or path in seen: continue
        seen.add(path)
        try:
            fonts.append(clockwork.font_option(str(path), path))
        except (OSError, clockwork.TTLibError, ValueError, KeyError):
            continue
    return sorted(fonts, key=lambda option: option["label"].casefold())


def main():
    for stream in (sys.stdin,sys.stdout,sys.stderr):
        if hasattr(stream,"reconfigure"):stream.reconfigure(encoding="utf-8")
    request = json.loads(sys.stdin.readline())
    operation = request.get("operation")
    if operation in {"preview","motion-preview","export","clock","save-style-font"}:
        Path(request["cacheRoot"]).mkdir(parents=True,exist_ok=True)
        Path(request["scratchRoot"]).mkdir(parents=True,exist_ok=True)
    if operation == "script-input":
        _,_,scene,width,height,properties=loaded_scene(request["theme"],request["project"])
        clock_ids=scene_clock_ids(scene["objects"])
        result={"scene":scene,"width":width,"height":height,"properties":properties,"clockLayerIds":clock_ids}
    elif operation == "features": result = scan_features(request["themes"], request.get("stream", False))
    elif operation == "inspect": result = inspect_theme(request)
    elif operation == "layer-thumbnails": result = layer_thumbnails(request)
    elif operation == "layer-plans":
        source = converter.read_scene(Path(request["theme"]["source"]))
        result = [layer_plan({**request,"theme":{**request["theme"],"resolvedScene":scene}},source) for scene in request["scenes"]]
    elif operation == "fonts": result = list_fonts(request.get("folder"))
    elif operation == "ffmpeg":
        import imageio_ffmpeg
        result = {"path": imageio_ffmpeg.get_ffmpeg_exe()}
    elif operation == "preview": result = prepare(request,fast=True)
    elif operation == "motion-preview": result = prepare(request)
    elif operation == "export": result = export(request)
    elif operation == "save-style-font": result = prepare_clock(request, config_for(request["project"],request["device"]))
    elif operation == "clock":
        config=config_for(request["project"],request["device"])
        root,clock=prepare_clock(request,config)
        config["组件示例"]={**{key:field["sample"] for key,field in clockwork.FIELDS.items() if "sample" in field},**request.get("widgetSamples",{})}
        result={"clock":clock,"clockRoot":str(root) if root else None,"config":config}
    else: raise converter.ConversionError("转换进程不支持此操作。")
    print(json.dumps({"event":"result","result":result},ensure_ascii=False,allow_nan=False),flush=True)


if __name__ == "__main__":
    try:main()
    except Exception as exc:
        traceback.print_exc(file=sys.stderr)
        print(json.dumps({"event":"error","message":error_message(exc)},ensure_ascii=False),flush=True)
        raise SystemExit(1)
