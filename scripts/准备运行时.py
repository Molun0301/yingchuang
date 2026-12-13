"""把转换器及依赖随桌面应用打包，用户无需单独安装 Python。"""
import argparse
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import urllib.request
import zipfile

for stream in (sys.stdout,sys.stderr):stream.reconfigure(encoding='utf-8')

ROOT=Path(__file__).resolve().parents[1]


def ffmpeg_runtime(platform, destination):
    cache=ROOT/'build/ffmpeg-downloads';cache.mkdir(parents=True,exist_ok=True)
    name='ffmpeg-n8.1-latest-'+('linux64-gpl-8.1.tar.xz' if platform=='linux' else 'win64-gpl-8.1.zip')
    archive=cache/name
    if not archive.exists():urllib.request.urlretrieve('https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/'+name,archive)
    if platform=='linux':
        with tarfile.open(archive) as package:
            member=next(item for item in package.getmembers() if item.name.endswith('/bin/ffmpeg'))
            with package.extractfile(member) as source,(destination/'ffmpeg').open('wb') as output:shutil.copyfileobj(source,output)
        (destination/'ffmpeg').chmod(0o755)
    else:
        with zipfile.ZipFile(archive) as package:
            member=next(name for name in package.namelist() if name.endswith('/bin/ffmpeg.exe'))
            (destination/'ffmpeg.exe').write_bytes(package.read(member))


def frozen_runtime(platform):
    work=ROOT/'build/pyinstaller';work.mkdir(parents=True,exist_ok=True)
    # 覆盖默认钩子，保留 Python 模块，同时省去依赖自带的旧 FFmpeg。
    hooks=work/'hooks';hooks.mkdir(exist_ok=True)
    (hooks/'hook-imageio_ffmpeg.py').write_text('hiddenimports = ["imageio_ffmpeg.binaries"]\n',encoding='utf-8')
    destination=ROOT/'runtime'/platform
    args=[sys.executable,'-I','-m','PyInstaller','--noconfirm','--clean','--onedir','--name','converter-worker',
          '--distpath',str(work/'dist'),'--workpath',str(work/'work'),'--specpath',str(work),
          '--paths',str(ROOT/'core'),'--collect-submodules','fontTools.ttLib.tables','--additional-hooks-dir',str(hooks),
          '--exclude-module','tkinter','--exclude-module','pytest','--exclude-module','IPython',
          '--add-data',str(ROOT/'core/预览模板.html')+':.',
          '--add-data',str(ROOT/'core/组件.json')+':.',str(ROOT/'core/应用桥接.py')]
    with (ROOT/'build/转换运行时.log').open('w') as log:subprocess.check_call(args,cwd=ROOT,stdout=log,stderr=subprocess.STDOUT)
    if destination.exists():shutil.rmtree(destination)
    shutil.copytree(work/'dist/converter-worker',destination,symlinks=True)
    if platform=='mac':
        import imageio_ffmpeg
        shutil.copy2(imageio_ffmpeg.get_ffmpeg_exe(),destination/'ffmpeg')
        (destination/'ffmpeg').chmod(0o755)
        from 编译网格 import build
        build('mac')
        print('macOS 转换运行时已生成',flush=True)
        return
    # 使用桌面系统已有的标准运行库，避免带入构建机较新的 glibc 依赖。
    for name in ('libstdc++.so.6','libgcc_s.so.1'):
        library=destination/'_internal'/name
        if library.exists():library.unlink()
    ffmpeg_runtime('linux',destination)
    from 编译网格 import build
    build('linux')
    print('Linux 转换运行时已生成：'+str(destination),flush=True)


def windows_runtime():
    cache=ROOT/'build/windows-downloads';cache.mkdir(parents=True,exist_ok=True)
    archive=cache/'python-3.12.10-embed-amd64.zip'
    if not archive.exists():urllib.request.urlretrieve('https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip',archive)
    destination=ROOT/'runtime/win'
    if destination.exists():shutil.rmtree(destination)
    destination.mkdir(parents=True,exist_ok=True)
    with zipfile.ZipFile(archive) as package:package.extractall(destination)
    wheels=cache/'wheels';wheels.mkdir(exist_ok=True)
    subprocess.check_call([sys.executable,'-I','-m','pip','download','--disable-pip-version-check','--only-binary=:all:',
                           '--platform','win_amd64','--python-version','312','--implementation','cp','--abi','cp312',
                           '--dest',str(wheels),'-r',str(ROOT/'core/requirements.txt')],cwd=ROOT)
    site=destination/'Lib/site-packages';site.mkdir(parents=True,exist_ok=True)
    for wheel in wheels.glob('*.whl'):
        with zipfile.ZipFile(wheel) as package:
            for name in package.namelist():
                if name.endswith('/'):continue
                parts=Path(name).parts
                if parts[:2]==('imageio_ffmpeg','binaries') and parts[-1].startswith('ffmpeg-'):continue
                if parts[0].endswith('.data'):
                    if len(parts)<3 or parts[1] not in {'purelib','platlib'}:continue
                    target=site/Path(*parts[2:])
                else:target=site/name
                target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(package.read(name))
    # 随包保留运行代码和许可证，省去依赖自带的测试与编译缓存。
    for directory in sorted(site.rglob('*'),key=lambda p:len(p.parts),reverse=True):
        if directory.is_dir() and directory.name in {'tests','__pycache__'}:shutil.rmtree(directory)
    (destination/'python312._pth').write_text('python312.zip\n.\nLib/site-packages\nimport site\n',encoding='utf-8')
    ffmpeg_runtime('win',destination)
    from 编译网格 import build
    build('win')
    print('Windows 转换运行时已生成：'+str(destination),flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('platform',choices=['linux','win','mac']);args=parser.parse_args()
    if args.platform in ('linux','mac'):frozen_runtime(args.platform)
    else:windows_runtime()
