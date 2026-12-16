"""独立场景验证逐层规划、透明帧替换与背屏动画预算。"""
from copy import deepcopy
from io import BytesIO, StringIO
import gzip
import json
import math
import os
from pathlib import Path
import struct
import sys
import xml.etree.ElementTree as ET
import zipfile

import pytest
from PIL import Image,ImageDraw,ImageFont

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'core'))
import 应用桥接 as bridge
import 场景动效 as motion


def write_json(path,data):
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(data,ensure_ascii=False),encoding='utf-8')


@pytest.fixture
def scene_request(tmp_path):
    source=tmp_path/'主题'
    write_json(source/'project.json',{'title':'逐层样例','type':'scene','file':'scene.json'})
    write_json(source/'models/picture.json',{'material':'materials/picture.json'})
    write_json(source/'materials/picture.json',{'passes':[{'shader':'genericimage4','textures':['picture.png']}]})
    Image.new('RGBA',(64,48),'#345678').save(source/'materials/picture.png')
    write_json(source/'scene.json',{'general':{'orthogonalprojection':{'width':64,'height':48}},'objects':[
        {'id':1,'name':'普通图层','image':'models/picture.json','origin':'32 24 0','size':'64 48'},
        {'id':2,'name':'水波图层','image':'models/picture.json','origin':'20 30 0','size':'20 16','parallaxDepth':'2 0',
         'effects':[{'file':'effects/waterripple/effect.json'}]},
        {'id':3,'name':'全屏后期','image':'models/util/fullscreenlayer.json',
         'effects':[{'file':'effects/color_grading/effect.json'},{'file':'effects/bloom/effect.json'}]},
        {'id':4,'name':'文字','text':'12:34'}]})
    scratch=tmp_path/'工作';scratch.mkdir()
    return {'operation':'layer-plan','theme':{'type':'scene','title':'逐层样例','source':str(source/'scene.json'),'engineRoots':[]},
            'project':{'version':2,'framing':{'scale':1,'x':.5,'y':.5},'showWidgets':False,'widgets':[],
                     'motion':{'fps':30},'properties':{},'layers':{}},
            'device':{'name':'测试背屏','width':320,'height':240},'cacheRoot':str(tmp_path/'缓存'),
            'scratchRoot':str(scratch),'exportStagingRoot':str(tmp_path),
            'buildDirectory':str(tmp_path/'builds'/'成品'),'outputFile':str(tmp_path/'导出'/'壁纸.mrc')}


def edit_scene(request):
    return json.loads(Path(request['theme']['source']).read_text(encoding='utf-8'))


def save_scene(request,scene):
    write_json(Path(request['theme']['source']),scene)


def test_reexport_loose_scene_uses_replaced_texture(scene_request):
    scene = edit_scene(scene_request)
    scene['objects'] = scene['objects'][:1]
    save_scene(scene_request, scene)
    texture = Path(scene_request['theme']['source']).parent/'materials/picture.png'
    request = {**scene_request, 'operation': 'export'}

    def export_pixel(name):
        result = bridge.export({**request, 'buildDirectory': str(Path(request['buildDirectory']).with_name(name))})
        with zipfile.ZipFile(result['path']) as package:
            asset = next(member for member in package.namelist() if member.startswith('assets/'))
            with Image.open(BytesIO(package.read(asset))) as image:
                return image.convert('RGB').getpixel((image.width//2, image.height//2))

    Image.new('RGBA', (64,48), 'red').save(texture)
    before = export_pixel('初次')
    Image.new('RGBA', (64,48), 'blue').save(texture)
    after = export_pixel('替换贴图后')
    assert before[0] > before[2] and after[2] > after[0], (before, after)


def test_inspect_returns_normalized_world_aligned_boxes(scene_request):
    scene=edit_scene(scene_request)
    scene['objects']=[
        {'id':10,'visible':False,'origin':'31 24 0','scale':'2 1 1','angles':[0,0,math.pi/2]},
        {'id':1,'parent':10,'image':'models/picture.json','origin':'5 4 0','size':'12 8'},
        {'id':2,'image':'models/picture.json','origin':'32 24 0'},
        {'id':3,'text':'Hi','origin':'60 4 0','size':'16 12'},
        {'id':4,'particle':'particles/unknown.json'},
        {'id':5,'image':'models/unknown.json'},
    ]
    save_scene(scene_request,scene)
    layers={layer['id']:layer for layer in bridge.inspect_theme(scene_request)['layers']}
    assert layers['1']['visible'] is False and layers['1']['box']==pytest.approx([23/64,2/48,31/64,26/48])
    assert layers['2']['box']==[0,0,1,1]
    assert layers['3']['box']==pytest.approx([52/64,38/48,1,1])
    assert layers['4']['box'] is None and layers['5']['box'] is None


def test_layer_thumbnails_dispatch_and_cache_per_layer(scene_request,monkeypatch):
    source=Path(scene_request['theme']['source']).parent
    (source/'font.ttf').write_bytes(Path(ImageFont.truetype('DejaVuSans.ttf',12).path).read_bytes())
    scene=edit_scene(scene_request)
    scene['objects']=[
        scene['objects'][0],
        {'id':4,'text':'Hello','font':'font.ttf','size':'160 70','visible':False},
        {'id':5,'particle':'particles/unknown.json'},
    ]
    save_scene(scene_request,scene)
    request={**scene_request,'operation':'layer-thumbnails','ids':[1,'4',5,999]}
    stdout=StringIO()
    monkeypatch.setattr(sys,'stdin',StringIO(json.dumps(request)))
    monkeypatch.setattr(sys,'stdout',stdout)
    bridge.main()
    thumbs=json.loads(stdout.getvalue())['result']['thumbnails']
    assert set(thumbs)=={'1','4'}
    for identifier,path in thumbs.items():
        path=Path(path)
        assert path.parent==Path(request['cacheRoot'])/'thumbs'
        with Image.open(path) as png:
            assert png.format=='PNG' and max(png.size)==96 and png.getbbox()
            if identifier=='1':assert png.size==(96,72) and png.getpixel((30,25))==(52,86,120,255)
    times={path:Path(path).stat().st_mtime_ns for path in thumbs.values()}
    assert bridge.layer_thumbnails(scene_request)=={'thumbnails':thumbs}
    assert all(Path(path).stat().st_mtime_ns==mtime for path,mtime in times.items())
    assert bridge.layer_thumbnails({**request,'ids':['4']})=={'thumbnails':{'4':thumbs['4']}}
    request['project']['layers']['4']={'text':'Different text','color':'1 0 0'}
    changed=bridge.layer_thumbnails(request)['thumbnails']
    assert changed['1']==thumbs['1'] and changed['4']!=thumbs['4']
    assert Path(changed['4']).read_bytes()!=Path(thumbs['4']).read_bytes()
    Image.new('RGBA',(64,48),'#ee88aa').save(source/'materials/picture.png')
    refreshed=bridge.layer_thumbnails(request)['thumbnails']
    assert refreshed['1']!=thumbs['1'] and refreshed['4']==changed['4']


def baked_frames(tmp_path,name,static=False,size=(40,30),count=20,bbox=(7,11,24,18)):
    folder=tmp_path/name;folder.mkdir()
    with gzip.open(folder/'frames.rgba.gz','wb') as stream:
        for index in range(count):
            image=Image.new('RGBA',size)
            w,h=max(8,size[0]//4),max(8,size[1]//4)
            x=0 if static else index%(size[0]-w)
            ImageDraw.Draw(image).rectangle((x,0,x+w-1,h-1),fill=(80,120,160,128))
            stream.write(image.tobytes())
    return {'dir':str(folder),'width':size[0],'height':size[1],'count':count,'fps':10.,'bbox':list(bbox)}


def test_layer_plan_main_reports_targets_hidden_and_unsupported(scene_request,monkeypatch):
    output=StringIO()
    monkeypatch.setattr(sys,'stdin',StringIO(json.dumps({**scene_request,'operation':'layer-plans','scenes':[None]})))
    monkeypatch.setattr(sys,'stdout',output)
    bridge.main()
    [result]=json.loads(output.getvalue())['result']
    # 调色层交给查色表测量，原时钟文字仍隐藏。
    assert result['targets']==[{'id':1,'name':'普通图层','kind':'image','reason':'完整渲染','motion':1.0},
                               {'id':2,'name':'水波图层','kind':'image','reason':'完整渲染','motion':1.9}]
    assert result['hidden']==[4]
    assert result['unsupported']==[]
    assert result['adjust']==[{'id':3,'kind':'compose','below':[1,2]}]


def test_layer_plan_includes_every_visible_layer_kind(scene_request):
    scene=edit_scene(scene_request)
    write_json(Path(scene_request['theme']['source']).parent/'particles/snow.json',{'emitter':[{'name':'boxrandom'}],'renderer':[{'name':'sprite'}]})
    write_json(Path(scene_request['theme']['source']).parent/'particles/mouse.json',{'emitter':[{'name':'boxrandom'}],'controlpoint':[{'flags':1}]})
    scene['objects']+=[{'id':5,'name':'雪','particle':'particles/snow.json'},{'id':6,'name':'跟随鼠标','particle':'particles/mouse.json'},
                       {'id':7,'name':'标题','text':'你好'},{'id':8,'name':'隐藏','image':'models/picture.json','visible':False},
                       {'id':9,'name':'投影层','image':'models/util/projectlayer.json','effects':[{'file':'effects/blur/effect.json'}]},
                       {'id':10,'name':'雾','image':'models/util/fullscreenlayer.json','effects':[{'file':'effects/clouds/effect.json'}]}]
    save_scene(scene_request,scene)
    plan=bridge.layer_plan(scene_request)
    assert [(t['id'],t['kind']) for t in plan['targets']]==[(1,'image'),(2,'image'),(5,'particle'),(7,'text'),(10,'image')]
    assert plan['hidden']==[4]
    assert plan['unsupported']==[]
    assert plan['adjust']==[{'id':3,'kind':'compose','below':[1,2]},{'id':9,'kind':'compose','below':[1,2,5,7]}]


def test_layer_plan_merges_composition_layer_with_single_layer_below(scene_request):
    scene=edit_scene(scene_request)
    # 只处理背景的模糊合成层继续合并；其上的调色层处理合并后的目标。
    scene['objects'].insert(1,{'id':9,'name':'背景模糊','image':'models/util/projectlayer.json','effects':[{'file':'effects/blur/effect.json'}]})
    save_scene(scene_request,scene)
    plan=bridge.layer_plan(scene_request)
    assert plan['targets'][0]=={'id':9,'name':'普通图层','kind':'image','reason':'合成层','motion':1.0,'members':[1]}
    assert [t['id'] for t in plan['targets']]==[9,2]
    assert plan['hidden']==[4]
    assert plan['adjust']==[{'id':3,'kind':'compose','below':[9,2]}]
    # 随时段变化的图层不并入合成层。
    assert [t['id'] for t in bridge.layer_plan({**scene_request,'varying':[1]})['targets']]==[1,2]


def test_layer_plan_keeps_video_textures_out_of_baking(scene_request):
    source=Path(scene_request['theme']['source']).parent
    (source/'materials/video.tex').write_bytes(b'TEXV0005\0TEXI0001\0'+struct.pack('<7i',0,34,64,48,64,48,0))
    write_json(source/'materials/picture.json',{'passes':[{'shader':'customimage','textures':['video.tex']}]})
    assert bridge.layer_plan(scene_request)['targets']==[]


def test_layer_plan_rejects_non_orthographic_scene(scene_request):
    scene=edit_scene(scene_request);scene['general']={};save_scene(scene_request,scene)
    with pytest.raises(ValueError,match='正交画布'):
        bridge.layer_plan(scene_request)


@pytest.mark.parametrize('kind',['image','particle'])
def test_baked_frames_replace_layers_and_export_with_bbox(scene_request,tmp_path,kind,monkeypatch):
    # 本测试核对烘焙帧本身的几何，导出压缩的裁切由 test_画质压缩.py 覆盖。
    import 画质压缩;monkeypatch.setattr(画质压缩,'fit_layers',lambda *args:{})
    scene=edit_scene(scene_request)
    # 原材质不存在也不应读取；粒子也无需经过原生贴图转换。
    scene['objects'][0]['image']='models/baked-only.json'
    scene['objects'][1].pop('image')
    scene['objects'][1][kind]='models/baked-only.json' if kind=='image' else 'particles/baked-only.json'
    scene['objects'][1].update(alpha=.3,color='.4 .5 .6',angles='0 0 .4',scale='-1 1 1')
    save_scene(scene_request,scene)
    scene_request['baked']={'1':baked_frames(tmp_path,'静态',static=True),
                            '2':baked_frames(tmp_path,'动态',bbox=(-3,5,38,26))}
    root,payload=bridge.prepare_graphics(scene_request)
    static,dynamic=payload['layers']
    assert [layer['id'] for layer in payload['layers']]==[1,2]
    assert 'sequence' not in static and len(list((root/'assets').glob(Path(static['asset']).stem+'*')))==1
    assert {key:dynamic[key] for key in ('x','y','w','h','rotation','flip_y','opacity','color')}=={
        'x':16,'y':18,'w':38,'h':26,'rotation':0,'flip_y':False,'opacity':1,'color':[1,1,1]}
    assert dynamic['motion']==1.9 and dynamic['source_depth']==2
    assert len(dynamic['sequence']['frames'])==20 and dynamic['sequence']['period']==2000
    assert 'blend' not in dynamic['sequence'] and 'blend_out' not in dynamic['sequence']
    assert len(list((root/'assets').iterdir()))==21
    assert '逐层完整渲染' in payload['restored']
    with Image.open(root/dynamic['asset']) as image:
        assert image.size==(40,30) and image.convert('RGBA').getchannel('A').getextrema()==(0,128)
    scene_request['operation']='export'
    result=bridge.export(scene_request)
    with zipfile.ZipFile(result['path']) as package:
        manifest=ET.fromstring(package.read('manifest.xml'))
        node=manifest.find("Image[@name='layer_2']")
        assert node.get('w')=='38*#scene_scale' and node.get('h')=='26*#scene_scale'
        assert {source.get('src') for source in node.findall('SourcesAnimation/Source')}==set(dynamic['sequence']['frames'])
        assert manifest.find("Group[@name='layer_2_blend']") is None
        assert set(dynamic['sequence']['frames'])<=set(package.namelist())
    assert Image.open(Path(result['folder'])/'画面预览.jpg').size==(320,240)


@pytest.mark.parametrize('size,limit',[((40,30),20_000),((160,120),30_000)])
def test_baked_animation_reduces_frames_then_size_within_budget(scene_request,tmp_path,monkeypatch,size,limit):
    scene_request['baked']={'1':baked_frames(tmp_path,'静态',static=True),
                            '2':baked_frames(tmp_path,'动态',size=size)}
    monkeypatch.setattr(motion,'ANIMATION_PIXEL_LIMIT',limit)
    root,payload=bridge.prepare_graphics(scene_request)
    sequence=payload['layers'][1]['sequence']
    assert 12<=len(sequence['frames'])<20 and sequence['period']==2000
    assert sequence['blend'] is True
    pixels=0
    for path in sequence['frames']:
        with Image.open(root/path) as image:
            pixels+=image.width*image.height
            if min(size)>=32:assert min(image.size)>=32 and image.width<size[0] and image.height<size[1]
    assert pixels<=int(limit*.88)


def test_baked_budget_keeps_all_affordable_frames(scene_request,tmp_path,monkeypatch):
    scene_request['baked']={'2':baked_frames(tmp_path,'动态',size=(40,44),count=60)}
    # 单层可用预算为 39600 像素，正好是单帧的 22.5 倍。
    monkeypatch.setattr(motion,'ANIMATION_PIXEL_LIMIT',45_000)
    _,payload=bridge.prepare_graphics(scene_request)
    sequence=payload['layers'][1]['sequence']
    assert len(sequence['frames'])==22 and sequence['blend'] is True


@pytest.mark.parametrize('opaque,expected',[(False,1),(True,0)])
def test_baked_blend_out_uses_retained_frame_alphas_across_loop(scene_request,tmp_path,monkeypatch,opaque,expected):
    folder=tmp_path/'淡化帧';folder.mkdir()
    size,count=(20,16),24
    with gzip.open(folder/'frames.rgba.gz','wb') as stream:
        for index in range(count):
            alpha=255 if opaque or index==count-1 else 0
            image=Image.new('RGBA',size,(index*10,80,120,alpha))
            # 透明组只有最后一张保留帧含可见像素，必须计入它到首帧的过渡。
            if not opaque and index==count-2:
                image.paste((220,80,120,128),(0,0,10,16))
            stream.write(image.tobytes())
    scene_request['baked']={'2':{'dir':str(folder),'width':size[0],'height':size[1],
                                 'count':count,'fps':10.,'bbox':[7,11,*size]}}
    monkeypatch.setattr(motion,'ANIMATION_PIXEL_LIMIT',5000)
    _,payload=bridge.prepare_graphics(scene_request)
    sequence=payload['layers'][1]['sequence']
    assert sequence['times']==[i*count//13*100 for i in range(13)]
    assert sequence['blend'] is True and sequence['blend_out']==expected


def test_baked_layers_share_remaining_animation_budget(scene_request,tmp_path,monkeypatch):
    scene_request['baked']={'1':baked_frames(tmp_path,'动态一'),'2':baked_frames(tmp_path,'动态二')}
    monkeypatch.setattr(motion,'ANIMATION_PIXEL_LIMIT',40_000)
    root,payload=bridge.prepare_graphics(scene_request)
    pixels=0
    for layer in payload['layers']:
        assert 12<=len(layer['sequence']['frames'])<20 and layer['sequence']['period']==2000
        for path in layer['sequence']['frames']:
            with Image.open(root/path) as image:pixels+=image.width*image.height
    assert pixels<=40_000


def test_baked_budget_fills_small_layer_before_larger_layer(scene_request,tmp_path,monkeypatch):
    scene_request['baked']={'1':baked_frames(tmp_path,'大层',count=60),
                            '2':baked_frames(tmp_path,'小层',size=(20,16))}
    monkeypatch.setattr(motion,'ANIMATION_PIXEL_LIMIT',80_000)
    root,payload=bridge.prepare_graphics(scene_request)
    large,small=payload['layers']
    assert [large['id'],small['id']]==[1,2]
    # 小层拿满帧后，剩余的 64000 像素可保留大层的 53 帧。
    assert len(large['sequence']['frames'])==53
    assert len(small['sequence']['frames'])==20
    pixels=0
    for layer,size in [(large,(40,30)),(small,(20,16))]:
        for path in layer['sequence']['frames']:
            with Image.open(root/path) as image:
                assert image.size==size
                pixels+=image.width*image.height
    assert pixels<=motion.ANIMATION_PIXEL_LIMIT


def test_fast_baking_only_reads_first_frame_and_applies_global_grade(scene_request,tmp_path,monkeypatch):
    scene=edit_scene(scene_request)
    scene['objects'][2]['effects'][0]['passes']=[{'constantshadervalues':{'brightness':.25}}]
    save_scene(scene_request,scene)
    scene_request['baked']={'2':baked_frames(tmp_path,'动态')}
    def unexpected_scan(record):
        pytest.fail('快速预览不应扫描后续帧')
    monkeypatch.setattr(motion,'baked_is_static',unexpected_scan)
    root,payload=bridge.prepare_graphics(scene_request,fast=True)
    layer=next(item for item in payload['layers'] if item['id']==2)
    assert 'sequence' not in layer
    with Image.open(root/layer['asset']) as image:
        assert image.convert('RGBA').getpixel((1,1))==(100,150,200,128)
        assert image.convert('RGBA').getpixel((1,29))[3]==0


@pytest.mark.parametrize('difference,static',[(8,True),(9,False)])
@pytest.mark.parametrize('channel',[0,3])
def test_static_detection_compares_every_frame_with_channel_threshold(scene_request,tmp_path,difference,static,channel):
    record=baked_frames(tmp_path,'微小变化')
    first=Image.new('RGBA',(40,30),(80,120,160,128))
    color=[80,120,160,128];color[channel]+=difference
    last=Image.new('RGBA',(40,30),tuple(color))
    (Path(record['dir'])/'frames.rgba.gz').write_bytes(gzip.compress(first.tobytes()*19+last.tobytes()))
    scene_request['baked']={'1':record,'2':baked_frames(tmp_path,'静态',static=True)}
    root,payload=bridge.prepare_graphics(scene_request)
    layer=payload['layers'][0]
    assert ('sequence' not in layer)==static
    assert len(list((root/'assets').iterdir()))==(2 if static else 21)


@pytest.mark.parametrize('size,changed,static',[((40,30),16,True),((40,30),17,False),
                                              ((332,332),55,True),((332,332),56,False)])
def test_static_detection_counts_changed_pixels_above_area_threshold(tmp_path,size,changed,static):
    record=baked_frames(tmp_path,'像素边界',size=size,count=2)
    first=Image.new('RGBA',size,(80,120,160,128));last=first.copy()
    for index in range(changed):last.putpixel((index%size[0],index//size[0]),(89,129,169,137))
    with gzip.open(Path(record['dir'])/'frames.rgba.gz','wb') as stream:
        stream.write(first.tobytes()+last.tobytes())
    assert motion.baked_is_static(record) is static


def test_small_moving_square_in_large_frames_remains_animated(scene_request,tmp_path):
    record=baked_frames(tmp_path,'小范围动画',size=(332,332))
    with gzip.open(Path(record['dir'])/'frames.rgba.gz','wb') as stream:
        for index in range(record['count']):
            image=Image.new('RGBA',(332,332))
            x=10+index*5
            ImageDraw.Draw(image).rectangle((x,100,x+7,107),fill=(80,120,160,128))
            stream.write(image.tobytes())
    scene_request['baked']={'1':record,'2':baked_frames(tmp_path,'静态',static=True)}
    _,payload=bridge.prepare_graphics(scene_request)
    assert len(payload['layers'][0]['sequence']['frames'])==20
    assert payload['layers'][0]['sequence']['period']==2000


def test_baked_cache_key_tracks_metadata_and_raw_file_changes(scene_request,tmp_path):
    baked={'2':baked_frames(tmp_path,'动态')}
    theme,project=scene_request['theme'],scene_request['project']
    original=bridge.graphic_key(theme,project,baked)
    assert original!=bridge.graphic_key(theme,project)
    for field,value in [('dir',str(tmp_path/'新目录')),('count',19),('width',39),('height',29),('fps',20.),('bbox',[0,0,20,20])]:
        changed=deepcopy(baked);changed['2'][field]=value
        if field=='dir':
            folder=Path(value);folder.mkdir()
            original_file=Path(baked['2']['dir'])/'frames.rgba.gz';stat=original_file.stat()
            (folder/'frames.rgba.gz').write_bytes(original_file.read_bytes())
            os.utime(folder/'frames.rgba.gz',ns=(stat.st_atime_ns,stat.st_mtime_ns))
        assert bridge.graphic_key(theme,project,changed)!=original
    path=Path(baked['2']['dir'])/'frames.rgba.gz';stat=path.stat()
    path.write_bytes(path.read_bytes()+b'\0')
    os.utime(path,ns=(stat.st_atime_ns,stat.st_mtime_ns))
    assert bridge.graphic_key(theme,project,baked)!=original
    path.write_bytes(path.read_bytes()[:-1])
    os.utime(path,ns=(stat.st_atime_ns,stat.st_mtime_ns+1_000_000))
    assert bridge.graphic_key(theme,project,baked)!=original

def test_baked_layers_keep_individual_fractional_rates_in_preview_and_manifest(scene_request,tmp_path,monkeypatch):
    import 画质压缩
    monkeypatch.setattr(画质压缩,'fit_layers',lambda *args:{})
    first=baked_frames(tmp_path,'短周期',count=17)
    second=baked_frames(tmp_path,'长周期',count=31)
    first['fps']=17/1.137
    second['fps']=31/2.413
    scene_request['baked']={'1':first,'2':second}
    _,payload=bridge.prepare_graphics(scene_request)
    for layer,count,period in zip(payload['layers'],[17,31],[1137,2413]):
        seq=layer['sequence']
        assert len(seq['frames'])==count and seq['period']==period
        assert seq['times']==[round(i*period/count) for i in range(count)]
    result=bridge.export(scene_request)
    with zipfile.ZipFile(result['path']) as package:
        manifest=ET.fromstring(package.read('manifest.xml'))
        for object_id,period in [(1,1137),(2,2413)]:
            node=manifest.find(f"Image[@name='layer_{object_id}']/SourcesAnimation")
            assert node.get('loop')=='true'
            sources=node.findall('Source')
            assert int(sources[-1].get('time'))==period
            assert sources[-1].get('src')==sources[0].get('src')


@pytest.mark.parametrize('fade_base',[False,True])
def test_baked_budget_sampling_preserves_uneven_source_intervals(scene_request,tmp_path,monkeypatch,fade_base):
    record=baked_frames(tmp_path,'预算周期',count=29)
    record['fps']=29/1.937
    scene_request['baked']={'1':baked_frames(tmp_path,'静态',static=True),'2':record}
    monkeypatch.setattr(motion,'ANIMATION_PIXEL_LIMIT',15000)
    _,payload=bridge.prepare_graphics(scene_request)
    layer=payload['layers'][1]
    seq=layer['sequence']
    assert len(seq['frames'])==12 and seq['period']==1937
    assert seq['times']==[round((i*29//12)/record['fps']*1000) for i in range(12)]
    assert len(set(b-a for a,b in zip(seq['times'],seq['times'][1:])))>1
    if not fade_base:seq['blend_out']=0
    layer.update(time=[[0,0],[1440,1]],rotation=13,travel=[[0,0,0],[1937,4,7]],fade=[[0,128],[1937,200]])
    config=bridge.config_for(scene_request['project'],scene_request['device'])
    manifest=ET.fromstring(bridge.converter.make_manifest(payload['width'],payload['height'],[layer],config))
    parent=manifest.find("Group[@name='time_2']")
    base,group=list(parent)
    if fade_base:
        assert base.tag=='Group' and base.get('name')=='layer_2_base'
        first=base.find('Image')
    else:
        first=base
    assert (first.tag,first.get('name'),group.tag,group.get('name'))==('Image','layer_2','Group','layer_2_blend')
    second=group.find('Image')
    for key in ('x','y','w','h','rotation','pivotX','pivotY','align','alignV'):
        assert second.get(key)==first.get(key)
    for tag in ('PositionAnimation','AlphaAnimation'):
        original,overlay=first.find(tag),second.find(tag)
        assert overlay.attrib==original.attrib
        assert [(item.tag,item.attrib) for item in overlay]==[(item.tag,item.attrib) for item in original]
    times,frames=seq['times']+[seq['period']],seq['frames']
    for image,expected in [(first,frames+frames[:1]),(second,frames[1:]+frames[:2])]:
        animation=image.find('SourcesAnimation')
        assert animation.get('loop')=='true'
        assert [(int(source.get('time')),source.get('src')) for source in animation]==list(zip(times,expected))
    alpha=group.find('AlphaAnimation')
    assert alpha.get('loop')=='true'
    assert [(int(item.get('time')),int(item.get('value'))) for item in alpha]==[
        point for at,end in zip(times,times[1:]) for point in ((at,0),(end-1,255))]+[(seq['period'],0)]
    if fade_base:
        faded=round(255*(1-seq['blend_out']))
        base_alpha=base.find('AlphaAnimation')
        assert faded<255 and base_alpha.get('loop')=='true'
        assert [(int(item.get('time')),int(item.get('value'))) for item in base_alpha]==[
            point for at,end in zip(times,times[1:]) for point in ((at,255),(end-1,faded))]+[(seq['period'],255)]


def test_multiple_layers_with_matching_parallax_compose_once(scene_request):
    scene=edit_scene(scene_request)
    scene["objects"][1].pop("parallaxDepth")
    scene["objects"].append({"id":5,"name":"折射","image":"models/util/projectlayer.json",
                             "effects":[{"file":"effects/refraction/effect.json"}]})
    save_scene(scene_request,scene)
    plan=bridge.layer_plan(scene_request)
    assert [(t["id"],t["members"]) for t in plan["targets"]]==[(5,[1,2,3])]
    assert not plan["adjust"]
    for varying in ([1],[3]):
        plan=bridge.layer_plan({**scene_request,"varying":varying})
        assert [t["id"] for t in plan["targets"]]==[1,2]


def test_nested_engine_assets_and_project_override(scene_request,tmp_path):
    engine=tmp_path/"assets"
    scene_request["theme"]["engineRoots"]=[str(engine)]
    fx=engine/"effects/waterripple"
    deps=["materials/effects/波.json","shaders/effects/波.frag","materials/effects/波.png","../wrong"]
    write_json(fx/"effect.json",{"dependencies":deps,"passes":[{"material":deps[0]}]})
    write_json(fx/deps[0],{"passes":[{"shader":"effects/波"}]})
    (fx/deps[1]).parent.mkdir(parents=True)
    (fx/deps[1]).write_text("uniform float g_Daytime;",encoding="utf-8")
    Image.new("RGB",(2,2),"blue").save(fx/deps[2])
    assert bridge.inspect_theme(scene_request)["daytimeLayerIds"]==[2]
    pkg=bridge.loaded_scene(scene_request["theme"],{})[0]
    assets=motion.SceneAssets(pkg,None,bridge.converter.decode_tex)
    assert assets.texture("effects/波").getpixel((0,0))==(0,0,255,255)
    write_json(Path(scene_request["theme"]["source"]).parent/deps[0],{"passes":[{"shader":"other"}]})
    assert bridge.inspect_theme(scene_request)["daytimeLayerIds"]==[]


def test_layer_plan_reads_only_video_header(scene_request,monkeypatch):
    folder=Path(scene_request["theme"]["source"]).parent
    write_json(folder/"materials/picture.json",{"passes":[{"textures":["v"]}]})
    (folder/"materials/v.tex").write_bytes(b"TEXV0005\0TEXI0001\0"+struct.pack("<ii",0,32)+b"0123456789")
    original=Path.read_bytes
    def read_bytes(file):
        assert file.suffix!=".tex"
        return original(file)
    monkeypatch.setattr(Path,"read_bytes",read_bytes)
    assert not bridge.layer_plan(scene_request)["targets"]
    scene_request["project"]["export"]={"quality":"high"}
    assert [t["id"] for t in bridge.layer_plan(scene_request)["targets"]]==[2]
