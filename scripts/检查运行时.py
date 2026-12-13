"""在目标系统中验证安装包所附的工作进程和媒体运行时。"""
import ctypes
import json
import os
from pathlib import Path
import subprocess
import sys

resources = Path(sys.argv[1]).resolve()
runtime = resources/"runtime"
windows = sys.platform == "win32"
ffmpeg = runtime/("ffmpeg.exe" if windows else "ffmpeg")
subprocess.run([ffmpeg,"-version"],check=True,stdout=subprocess.DEVNULL)
ctypes.CDLL(str(runtime/("scene-raster.dll" if windows else "scene-raster.so")))
command = [runtime/"python.exe","-I",resources/"core/应用桥接.py"] if windows else [runtime/"converter-worker"]
env = dict(os.environ,YINGCHUANG_RUNTIME=str(runtime),YINGCHUANG_CORE=str(resources/"core"),IMAGEIO_FFMPEG_EXE=str(ffmpeg))
request = {"operation":"features","themes":[{"id":"fixture","source":str(Path("test-results/窗口样例/scene.json").resolve())}]}
output = subprocess.check_output(command,input=json.dumps(request).encode(),env=env,timeout=90)
assert json.loads(output.splitlines()[-1])["result"]["fixture"]["xray"][0]["texture"] == "hidden.png"
print("Runtime checks passed")
