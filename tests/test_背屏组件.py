"""验证字体替换、组件动态排版以及完整产物中的共用预览。"""
from datetime import datetime
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
import zipfile

from fontTools import subset
from fontTools.ttLib import TTCollection, TTFont
from PIL import Image, ImageFont
import pytest

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'core'))
import 应用桥接 as bridge
import 背屏时钟 as clockwork
import 背屏转换 as converter


def font_data():
    return Path(ImageFont.truetype('DejaVuSans.ttf',12).path).read_bytes()


def project_for(*visible):
    widgets=[{'key':key} for key in dict.fromkeys((*clockwork.CORE_KEYS,*visible))]
    widget_for(widgets,'time')['color']='#42b5a6'
    return {'version':2,'framing':{'scale':1,'x':.5,'y':.5,'flip':False},'showWidgets':True,'widgets':widgets,
            'motion':{'fps':30},'properties':{},'layers':{},'export':{'mode':'layers','quality':'standard'}}


def widget_for(widgets,key):
    return next(item for item in widgets if item['key']==key)


def test_embedded_font_collection_lists_and_renders_each_face(tmp_path):
    font_path = tmp_path / 'collection.ttc'
    collection = TTCollection()
    with TTFont(BytesIO(font_data())) as regular, TTFont(BytesIO(font_data())) as bold:
        bold['OS/2'].usWeightClass = 700
        collection.fonts = [regular, bold]
        collection.save(font_path)
    source = tmp_path / 'scene.json'
    source.write_text(json.dumps({
        'general': {'orthogonalprojection': {'width': 200, 'height': 100}},
        'objects': [{'id': 1, 'name': 'time', 'text': '18:24', 'font': font_path.name}],
    }), encoding='utf-8')
    theme = {'type': 'scene', 'source': str(source)}
    option = next(font for font in bridge.inspect_theme({'theme': theme})['fonts']
                  if font['value'] == 'theme:collection.ttc')
    assert [(face['index'], face['weight']) for face in option['faces']] == [(0, 400), (1, 700)]

    project = project_for()
    time = widget_for(project['widgets'], 'time')
    device = {'name': '测试', 'width': 976, 'height': 596}
    (tmp_path / 'assets').mkdir()
    for index, weight in [(1, 700), (0, 400)]:
        time.update(font=option['value'], art={'face': index})
        config = bridge.config_for(project, device)
        clock = clockwork.build_clock(tmp_path, config, bridge.selected_clock_fonts(theme, project))
        assert clock['fonts']['时间']['集合序号'] == index
        assert clock['fonts']['时间']['实际字重'] == weight


def test_v2_project_config_and_clock_apply_widget_settings(tmp_path):
    source=tmp_path/'scene.json'
    source.write_text(json.dumps({'general':{'orthogonalprojection':{'width':200,'height':100}},
                                  'objects':[{'id':1,'name':'time','text':'18:24','font':'font.ttf'}]}))
    font=tmp_path/'font.ttf';font.write_bytes(font_data())
    scratch=tmp_path/'scratch';scratch.mkdir()
    project=project_for()
    project.update(framing={'scale':1.5,'x':.25,'y':.75,'flip':True},
                   widgets=[{'key':'time','font':str(font),'color':'#abcdef','seconds':True,'hourFormat':'auto',
                             'x':.7,'size':55,'align':'right','effect':'shadow'},
                            {'key':'week','language':'zh'},{'key':'text','text':'Hello','label':False}],
                   properties={'__videoVolume':.5},export={'mode':'layers','quality':'high'})
    theme={'type':'scene','source':str(source),'scriptResult':{'clockFormats':{'1':'12'}}}
    request={'project':project,'theme':theme,'cacheRoot':str(tmp_path/'cache'),'scratchRoot':str(scratch)}
    device={'width':976,'height':596,'name':'测试机型'}
    config=bridge.config_for(project,device)
    assert [config[key] for key in ('画面缩放','横向取景','纵向取景','水平翻转')]==[1.5,.25,.75,True]
    assert config['显示秒'] and config['时制']=='auto' and config['星期语言']=='中文'
    assert config['时钟颜色']['time']=='#abcdef' and config['导出画质']=='high' and config['视频音量']==.5
    rows=config['时钟排版']
    assert set(rows)==set(clockwork.WIDGETS)
    assert {key for key,row in rows.items() if row['visible']}=={'time','week','text'}
    assert rows['time']=={'visible':True,'x':.7,'y':clockwork.WIDGETS['time']['y'],'size':55,'align':'right',
                          'label':True,'language':'zh','effect':'shadow',
                          **{name: clockwork.WIDGET_DATA['artDefaults'][name] for name in ('art','graphic','clockDesign')}}
    assert rows['text']['text']=='Hello' and rows['text']['label'] is False
    assert bridge.selected_clock_fonts(theme,project)['时间'][1]['字体文件']==str(font)
    _,clock=bridge.prepare_clock(request,config)
    time=next(row for row in clock['rows'] if row['key']=='time')
    assert time['hourFormat']=='12' and len(time['pieces'])==8
    project['showWidgets']=False
    config=bridge.config_for(project,device)
    assert all(not row['visible'] for row in config['时钟排版'].values())
    assert bridge.prepare_clock(request,config)==(None,None)


@pytest.mark.parametrize('property_visible,parent_visible,text,expected',[
    (True,True,'12:34',True),(False,True,'12:34',False),(True,False,'12:34',False),(True,True,' ',False),
])
def test_rotated_source_time_uses_visibility_and_font(tmp_path,property_visible,parent_visible,text,expected):
    scene={'general':{'orthogonalprojection':{'width':200,'height':100}},'objects':[
        {'id':478,'name':'时间','parent':1,'text':text,'font':'font.ttf','angles':'0 1.01229 0',
         'visible':{'user':'newproperty','value':True}},
        {'id':1,'visible':parent_visible}]}
    source=tmp_path/'scene.json';source.write_text(json.dumps(scene),encoding='utf-8')
    props={'newproperty':{'value':property_visible}}
    (tmp_path/'project.json').write_text(json.dumps({'general':{'properties':props}}),encoding='utf-8')
    data=font_data();(tmp_path/'font.ttf').write_bytes(data)
    scratch=tmp_path/'scratch';scratch.mkdir()
    project=project_for()
    theme={'type':'scene','source':str(source),'resolvedScene':scene}
    request={'project':project,'theme':theme,'cacheRoot':str(tmp_path/'cache'),'scratchRoot':str(scratch)}
    config=bridge.config_for(project,{'width':976,'height':596,'name':'测试机型'})
    assert converter.world_transforms(scene['objects'],props,200,100,[])[478] is None
    _,clock=bridge.prepare_clock(request,config)
    for row in (config['时钟排版']['time'],widget_for(clock['rows'],'time')):
        assert row['sourceVisible'] is expected and row['visible'] is expected
    if expected:
        assert clock['fonts']['时间']['源图层']==[{'编号':478,'名称':'时间'}]
        assert clock['fonts']['时间']['SHA-256']==sha256(data).hexdigest()


def test_font_without_digits_keeps_time_with_fallback(tmp_path):
    with TTFont(BytesIO(font_data())) as font:
        reduced=subset.Subsetter();reduced.populate(text='ABCDEFGHIJKLMNOPQRSTUVWXYZ: .');reduced.subset(font)
        stream=BytesIO();font.save(stream)
    data=stream.getvalue()
    assert '0' in clockwork.missing_glyphs(clockwork.font_coverage(data)[1],'0123456789')
    (tmp_path/'assets').mkdir()
    selected={role:(data,{'字体文件':'无数字.ttf'}) for role in clockwork.ROLES}
    clock=clockwork.build_clock(tmp_path,converter.DEFAULTS,selected)
    assert any(row['key']=='time' for row in clock['rows'])
    assert clock['fonts']['时间']['SHA-256']!=sha256(data).hexdigest()
    assert any(item['key']=='time' and '缺少' in item['message'] and '已临时改用' in item['message'] for item in clock['warnings'])
    assert (tmp_path/'assets/clock_time_num_8.png').is_file()


def test_missing_theme_and_explicit_widget_font_are_warnings(tmp_path):
    scene={'general':{'orthogonalprojection':{'width':100,'height':60}},'objects':[
        {'id':1,'name':'clock','text':'10:08','font':'fonts/缺失.ttf','origin':'50 30 0'}]}
    (tmp_path/'scene.json').write_text(json.dumps(scene),encoding='utf-8')
    (tmp_path/'project.json').write_text(json.dumps({'type':'scene','file':'scene.json'}),encoding='utf-8')
    theme={'type':'scene','source':str(tmp_path/'scene.json')}
    detail=bridge.inspect_theme({'theme':theme,'project':{}})
    assert detail['hasClock'] is True and '未随壁纸提供' in detail['fontIssue']
    assert detail['sourceFonts']=={} and detail['sourceColors']=={}
    project=project_for('lunar','steps','weather')
    config=bridge.config_for(project,{'width':976,'height':596,'name':'测试机型'})
    (tmp_path/'assets').mkdir()
    clock=clockwork.build_clock(tmp_path,config,bridge.selected_clock_fonts(theme,project))
    assert [item['key'] for item in clock['warnings']]==['week','date','time']
    assert {'lunar','steps','weather'}<={row['key'] for row in clock['rows']}
    widget_for(project['widgets'],'steps')['font']=str(tmp_path/'不存在.ttf')
    selected=bridge.selected_clock_fonts(theme,project)
    assert selected['时间'][0] is None and selected['steps'][0] is None
    assert selected['steps'][1]['提醒']
    clock=clockwork.build_clock(tmp_path,config,selected)
    assert any(item['key']=='steps' and '无法读取步数字体' in item['message'] for item in clock['warnings'])
    data=font_data();chosen=tmp_path/'选中的字体.ttf';chosen.write_bytes(data)
    widget_for(project['widgets'],'steps')['font']=str(chosen)
    assert bridge.selected_clock_fonts(theme,project)['steps'][0]==data


def test_fallback_prefers_regular_weight():
    candidates=clockwork.fallback_candidates()
    noto=[path for path in candidates if path.stem.startswith('NotoSansCJK-')]
    if len(noto)>1 and any('Regular' in path.stem for path in noto):
        assert 'Regular' in noto[0].stem


@pytest.fixture(scope='module',params=['zh','en'])
def widgets(tmp_path_factory,request):
    stage=tmp_path_factory.mktemp('背屏组件');(stage/'assets').mkdir()
    project=project_for('lunar','steps','distance','temperature','weather','range','air','sunrise','sunset','battery','text')
    for key,align in (('steps','left'),('distance','right'),('temperature','center')):
        widget_for(project['widgets'],key)['align']=align
    widget_for(project['widgets'],'text')['text']='今天也要开心'
    for row in project['widgets']:row['language']=request.param
    widget_for(project['widgets'],'time')['effect']='shadow'
    widget_for(project['widgets'],'week')['effect']='outline'
    widget_for(project['widgets'],'distance')['effect']='outline'
    widget_for(project['widgets'],'weather')['effect']='shadow'
    config=bridge.config_for(project,{'width':976,'height':596,'name':'测试机型','safeLeft':.32,
                                  'camera':{'x':152,'ys':[151,451],'r':102},'cornerRadius':84})
    selected={role:(font_data(),{'字体文件':'本机字体'}) for role in clockwork.ROLES}
    clock=clockwork.build_clock(stage,config,selected)
    config['组件示例']={**{key:field['sample'] for key,field in clockwork.FIELDS.items() if 'sample' in field},
                        'steps':10002,'dist':9.995,'temp':-8,'lm':12,'ld':29}
    image=Image.new('RGBA',(32,20),'#123456');image.save(stage/'assets/bg.png')
    layers=[{'id':1,'asset':'assets/bg.png','x':488,'y':298,'w':976,'h':596,'motion':1,'rotation':0,'image':image}]
    package,report=converter.write_product(stage,976,596,layers,config,'组件检查',[],[],{},'image',clock)
    return stage,config,clock,package,report


@pytest.mark.parametrize('language',['zh','en'])
@pytest.mark.parametrize('label',[True,False])
def test_all_localized_widgets_have_complete_glyphs_and_manifest(tmp_path,monkeypatch,language,label):
    definitions=[spec for spec in clockwork.WIDGETS.values() if spec.get('lang')]
    project=project_for(*(spec['key'] for spec in definitions))
    for row in project['widgets']:row.update(language=language,label=label)
    config=bridge.config_for(project,{'width':976,'height':596,'name':'测试机型'})
    config['组件示例']={'lm':23,'ld':29}
    (tmp_path/'assets').mkdir()
    written,needed={},{}
    original_text,original_glyph,original_resolve=clockwork.write_text,clockwork.write_glyph,clockwork.resolve_font

    def record_text(stage,file,text,*args):
        written[file]=text
        return original_text(stage,file,text,*args)

    def record_glyph(stage,file,text,*args):
        written[file]=text
        return original_glyph(stage,file,text,*args)

    def record_font(data,glyphs,size,name,source):
        needed[name]=set(glyphs)
        return original_resolve(data,glyphs,size,name,source)

    monkeypatch.setattr(clockwork,'write_text',record_text)
    monkeypatch.setattr(clockwork,'write_glyph',record_glyph)
    monkeypatch.setattr(clockwork,'resolve_font',record_font)
    selected={role:(font_data(),{'字体文件':'本机字体'}) for role in clockwork.ROLES}
    clock=clockwork.build_clock(tmp_path,config,selected)
    rows={row['key']:row for row in clock['rows']}
    expected={'week':'FRIDAY','lunar':'Lunar L12/30','steps':'6542 steps','distance':'4.36 km','calories':'238 kcal',
              'active':'Active 32 min','goal':'Goal 82%','weather':'Cloudy','humidity':'Humidity 64%',
              'air':'AQI Good','sunrise':'Sunrise 06:42','sunset':'Sunset 17:08','battery':'Battery 86%','sms':'SMS 2','calls':'Missed 1'}
    bare={'lunar':'L12/30','steps':'6542','distance':'4.36','calories':'238','active':'32','goal':'82%',
          'humidity':'64%','air':'Good','sunrise':'06:42','sunset':'17:08','battery':'86%','sms':'2','calls':'1'}
    if not label:expected.update(bare)
    values=clockwork.field_values(datetime(2026,11,13,10,8),config['组件示例'])
    for spec in definitions:
        row=rows[spec['key']]
        assert row['language']==language
        if spec['key']=='week':
            assert clock['week_names']==list(clockwork.WEEK_EN if language=='en' else clockwork.WEEK_ZH)
            texts=[written[file] for file in row['weekdays']]
        else:
            texts=[written[seg['asset']] for seg in row['segments'] if seg['t']=='s']
            for seg in row['segments']:
                if seg['t']=='c':
                    choices=clockwork.FIELDS[seg['f']]['choices_en' if language=='en' else 'choices']
                    assert [written[file] for file in seg['assets']]==choices
                    texts+=choices
            if row.get('digits'):texts+='0123456789'
            if row.get('dot'):texts+='.'
        assert set(''.join(texts))<=needed[spec['name']]
        if language=='en':
            assert clockwork.missing_glyphs(clockwork.font_coverage(font_data())[1],''.join(texts))==''
            _,parts=clockwork.row_parts(row,values)
            assert ''.join(written[file] for file,_,_ in parts)==expected[spec['key']]
    image=Image.new('RGBA',(32,20),'#123456');image.save(tmp_path/'assets/bg.png')
    layers=[{'id':1,'asset':'assets/bg.png','x':488,'y':298,'w':976,'h':596,'motion':1,'rotation':0,'image':image}]
    package,_=converter.write_product(tmp_path,976,596,layers,config,'组件语言检查',[],[],{},'image',clock)
    with zipfile.ZipFile(package) as archive:
        assert set(clock['assets'])<=set(archive.namelist())
        root=ET.fromstring(archive.read('manifest.xml'))
    referenced=set()
    for row in clock['rows']:
        group=root.find(f"Group[@name='clock_{row['key']}']")
        assert group is not None
        for node in group.iter('Image'):
            src=node.get('src')
            if node.get('srcid') is None:
                assert src in clock['assets'];referenced.add(src)
            else:
                path=PurePosixPath(src)
                files={file for file in clock['assets'] if re.fullmatch(re.escape(str(path.with_suffix('')))+r'_\d+'+re.escape(path.suffix),file)}
                assert files;referenced.update(files)
    assert referenced==set(clock['assets'])


def test_widget_assets_binders_and_complete_product(widgets):
    stage,config,clock,package,report=widgets
    rows={row['key']:row for row in clock['rows']}
    assert 'calories' not in rows and rows['steps']['size']==24
    assert set(config['时钟排版'])==set(clockwork.WIDGETS)
    assert all(item['message'] in report['未迁移及注意事项'] for item in clock['warnings'])
    with zipfile.ZipFile(package) as archive:
        root=ET.fromstring(archive.read('manifest.xml'))
        assert set(clock['assets'])<=set(archive.namelist()) and archive.testzip() is None
    for node in root.iter('Image'):
        src=node.get('src')
        if not src or src=='assets/bg.png':continue
        if node.get('srcid') is None:assert src in clock['assets']
        else:
            path=PurePosixPath(src)
            assert any(re.fullmatch(re.escape(str(path.with_suffix('')))+r'_\d+'+re.escape(path.suffix),file) for file in clock['assets'])
    assert root.get('useVariableUpdater')=='Battery,DateTime.Minute'
    health=root.find("VariableBinders/ContentProviderBinder[@name='MiSteps']")
    assert health.get('uri')=='content://com.mi.health.provider.main/activity/steps/brief'
    assert health.get('columns')=='steps,goal,distance,energy,strength_duration,summary'
    assert health.get('countName')=='hasSteps'
    assert all(node.get('type')=='string' for node in health.findall('Variable'))
    weather=root.find("VariableBinders/ContentProviderBinder[@name='WeatherProvider']")
    assert weather.get('uri')=='content://weather/actualWeatherData/1' and weather.get('countName')=='hasweather'
    assert weather.find("Variable[@name='weather_temphigh']").get('type')=='string[]'
    commands={node.get('name'):node.get('expression') for node in weather.findall('Trigger/VariableCommand')}
    assert commands['yc_tmax']=='@weather_temphigh[0]' and commands['yc_tmin']=='@weather_templow[0]'
    assert commands['yc_rise_h']=="formatDate('H',#weather_sunrise)" and commands['yc_set_m']=="formatDate('m',#weather_sunset)"
    for action in ('init','resume'):
        assert {node.get('name') for node in root.findall(f"ExternalCommands/Trigger[@action='{action}']/BinderCommand")}=={'MiSteps','WeatherProvider'}
    watch=root.find("Var[@name='yc_minute_watch']")
    assert watch.get('expression')=='#minute' and watch.get('threshold')=='1'
    assert watch.find('Trigger/BinderCommand').get('name')=='MiSteps'
    assert all('<' not in value and '>' not in value for node in root.iter() for value in node.attrib.values())


@pytest.mark.parametrize('samples',[{'steps':0,'dist':0,'temp':-1,'wx':-1,'lm':0,'ld':0},
                                  {'steps':98765,'dist':9.995,'temp':-18,'wx':25,'lm':12,'ld':29},
                                  {'steps':999999,'dist':123.45,'temp':0,'wx':99,'lm':23,'ld':30}])
def test_python_and_shared_js_row_parts_match(widgets,samples):
    _,_,clock,_,_=widgets
    values=clockwork.field_values(datetime(2026,11,13,13,8,42),samples)
    script="const w=require('./core/组件绘制.cjs');let s='';process.stdin.on('data',x=>s+=x);process.stdin.on('end',()=>{const p=JSON.parse(s);console.log(JSON.stringify(p.rows.map(r=>w.rowParts(r,p.values))))});"
    result=subprocess.run(['node','-e',script],cwd=ROOT,input=json.dumps({'rows':clock['rows'],'values':values}),text=True,capture_output=True,check=True)
    for row,js in zip(clock['rows'],json.loads(result.stdout)):
        width,parts=clockwork.row_parts(row,values)
        assert js=={'w':width,'parts':[{'file':file,'x':x,'w':w} for file,x,w in parts]}


def evaluate(expression,variables):
    def choose(*items):
        return next((items[i+1] for i in range(0,len(items)-1,2) if items[i]),items[-1])
    functions={'int':int,'min':min,'max':max,'abs':abs,'num':float,'ifelse':choose,
               'gt':lambda a,b:int(a>b),'ge':lambda a,b:int(a>=b),'lt':lambda a,b:int(a<b),
               'le':lambda a,b:int(a<=b),'eq':lambda a,b:int(a==b)}
    text=re.sub(r'[#@](\w+)',lambda match:repr(variables[match[1]]),expression)
    return eval(text,{'__builtins__':{}},functions)


@pytest.mark.parametrize('steps,distance,temp,choice',[(0,0,-1,0),(9,9.995,0,26),(10002,123.45,-19,25),(999999,999.99,18,1)])
def test_manifest_dynamic_images_match_preview_layout(widgets,steps,distance,temp,choice):
    _,config,clock,package,_=widgets
    samples={'steps':steps,'dist':distance,'temp':temp,'wx':choice,**{k:config['组件示例'][k] for k in ('lm','ld')}}
    values=clockwork.field_values(datetime(2026,11,13,10,8),samples)
    variables={'MiSteps_steps':str(steps),'MiSteps_distance':str(distance),'weather_temperature':temp,'weather_id':choice,
               'month_lunar':0,'month_lunar_leap':1,'date_lunar':30,'view_width':976,'view_height':596,'clock_unit':1}
    with zipfile.ZipFile(package) as archive:root=ET.fromstring(archive.read('manifest.xml'))
    for row in clock['rows']:
        if row['key'] not in {'steps','distance','temperature','weather','lunar'}:continue
        group=root.find(f"Group[@name='clock_{row['key']}']")
        assert evaluate(group.get('x'),variables)==976*row['nx']
        actual=[]
        for node in group:
            if node.tag=='Var':variables[node.get('name')]=evaluate(node.get('expression'),variables)
            elif node.tag=='Image':
                if node.get('visibility') and not evaluate(node.get('visibility'),variables):continue
                file=node.get('src')
                if node.get('srcid') is not None:
                    path=PurePosixPath(file);file=str(path.with_name(path.stem+'_'+str(int(evaluate(node.get('srcid'),variables)))+path.suffix))
                assert file in clock['assets']
                actual.append((file,evaluate(node.get('x'),variables),evaluate(node.get('w'),variables)))
        width,parts=clockwork.row_parts(row,values)
        shift=width/2 if row['align']=='left' else -width/2 if row['align']=='right' else 0
        margin=2*row.get('pad',0)
        assert actual==[(file,x+shift,w+margin) for file,x,w in parts]
        assert all(evaluate(node.get('h'),variables)==row['h']+margin for node in group.findall('Image'))


def test_export_preview_runs_shared_rows_and_real_camera(widgets):
    stage,config,clock,_,_=widgets
    html=(stage/'交互预览.html').read_text(encoding='utf-8')
    assert '__WIDGET_DRAW__' not in html and '__SCENE_DATA__' not in html
    script=re.search(r'<script>(.*?)</script>',html,re.S)[1]
    harness=r"""
const fs=require('fs'), vm=require('vm'), code=fs.readFileSync(0,'utf8'), elements={}, draws=[];
const context={drawImage:(image,x,y,w,h)=>draws.push([image.src,x+w/2,y+h/2,w,h])};
function element(){return {style:{setProperty(){}},children:[],classList:{add(){}},appendChild(child){this.children.push(child)},replaceChildren(){this.children=[]},addEventListener(){},setAttribute(){},getContext(){return context}}}
const sandbox=vm.createContext({document:{getElementById(id){return elements[id]??=element()},createElement:element,documentElement:{dataset:{}},body:element()},location:{search:''},URLSearchParams,Image:class{set src(v){this.file=v;this.onload()}get src(){return this.file}},requestAnimationFrame(){}});
vm.runInContext(code,sandbox);
setImmediate(()=>{vm.runInContext('drawClock(new Date(2026,10,13,10,8,12))',sandbox);console.log(JSON.stringify({draws,camera:elements.camera.children.map(x=>x.style),radius:elements.screen.style.borderRadius}))});
"""
    result=subprocess.run(['node','-e',harness],input=script,text=True,capture_output=True,check=True)
    result=json.loads(result.stdout)
    values=clockwork.field_values(datetime(2026,11,13,10,8,12),config['组件示例'])
    expected=[]
    for row in clock['rows']:
        width,parts=clockwork.row_parts(row,values)
        shift=width/2 if row['align']=='left' else -width/2 if row['align']=='right' else 0
        margin=2*row.get('pad',0)
        expected.extend((file,row['nx']*976+x+shift,row['ny']*596,w+margin,row['h']+margin) for file,x,w in parts)
    assert len(result['draws'])==len(expected)
    for actual,(file,*geometry) in zip(result['draws'],expected):
        assert actual[0]==file and actual[1:]==pytest.approx(geometry)
    assert len(result['camera'])==3
    assert result['camera'][0]['left']==str(152/976*100)+'%'
    assert result['camera'][1]['top']==str(451/596*100)+'%'
    assert result['camera'][2]['left']=='32%'
    assert result['radius']


def test_samples_do_not_change_glyph_cache_and_reach_preview(tmp_path):
    source=tmp_path/'原图.png';Image.new('RGB',(48,32),'#123456').save(source)
    (tmp_path/'scratch').mkdir()
    request={'theme':{'type':'image','source':str(source),'title':'示例'},'project':project_for('lunar','steps'),
             'device':{'width':976,'height':596,'name':'测试机型'},'cacheRoot':str(tmp_path/'cache'),
             'scratchRoot':str(tmp_path/'scratch'),'widgetSamples':{'lm':13,'ld':28}}
    first=bridge.prepare(request)
    assert first['clock']['warnings'] and first['config']['组件示例']['lm']==13
    assert first['config']['组件示例']['steps']==6542
    request['widgetSamples']={'lm':1,'ld':2}
    root,clock=bridge.prepare_clock(request,first['config'])
    assert str(root)==first['clockRoot'] and clock==first['clock']
    second=bridge.prepare(request)
    assert second['clockRoot']==first['clockRoot'] and second['config']['组件示例']['lm']==1
    canvas=Image.new('RGBA',(976,596));seen=[]
    original=clockwork.row_parts
    def record(row,values):
        seen.append(values)
        return original(row,values)
    from unittest.mock import patch
    with patch.object(clockwork,'row_parts',record):
        clockwork.draw_clock(canvas,root,clock,488,298,1,second['config']['组件示例'])
    assert seen and all(value['lm']==1 and value['ld']==2 for value in seen)


@pytest.mark.parametrize('effect,color,contrast,max_opacity',[
    ('shadow','#ffffff',(0,0,0),115),('outline','#000000',(255,255,255),255),
])
def test_glyph_effect_expands_bitmap_and_static_preview(tmp_path,effect,color,contrast,max_opacity):
    (tmp_path/'scratch').mkdir()
    font=tmp_path/'font.ttf';font.write_bytes(font_data())
    project=project_for('text')
    widget=widget_for(project['widgets'],'text')
    widget.update(text='HI',font=str(font),color=color,x=.5,y=.5,size=80)
    request={'theme':{'type':'image'},'project':project,'cacheRoot':str(tmp_path/'cache'),'scratchRoot':str(tmp_path/'scratch')}
    device={'width':976,'height':596,'name':'测试机型'}
    plain_root,plain=bridge.prepare_clock(request,bridge.config_for(project,device))
    widget['effect']=effect
    root,clock=bridge.prepare_clock(request,bridge.config_for(project,device))
    assert root!=plain_root
    row=next(item for item in clock['rows'] if item['key']=='text')
    pad=row['pad']
    assert pad>0 and {key:value for key,value in row.items() if key!='pad'}==next(
        item for item in plain['rows'] if item['key']=='text')
    file=row['segments'][0]['asset']
    with Image.open(root/file) as image, Image.open(plain_root/file) as base:
        assert image.size==tuple(edge+2*pad*clockwork.RASTER_SCALE for edge in base.size)
        shades=[alpha for r,g,b,alpha in image.getdata() if (r,g,b)==contrast and alpha]
        assert 0<max(shades)<=max_opacity
        rendered=image.resize((row['w']+2*pad,row['h']+2*pad),Image.Resampling.LANCZOS)
    canvas=Image.new('RGBA',(976,596))
    clockwork.draw_clock(canvas,root,{**clock,'rows':[row]},488,298,1)
    expected=Image.new('RGBA',canvas.size)
    expected.alpha_composite(rendered,(round(488-rendered.width/2),round(298-rendered.height/2)))
    assert canvas.tobytes()==expected.tobytes()


def test_real_font_weights_are_rendered_per_widget(tmp_path):
    regular = Path(ImageFont.truetype('DejaVuSans.ttf', 12).path)
    bold = Path(ImageFont.truetype('DejaVuSans-Bold.ttf', 12).path)
    normal, heavy = (clockwork.font_option(str(path), path)['faces'][0] for path in (regular, bold))
    assert normal['group'] == heavy['group'] and [normal['weight'], heavy['weight']] == [400, 700]
    variable = Path('/usr/share/fonts/truetype/ubuntu/UbuntuSansMono[wght].ttf')
    if not variable.is_file(): pytest.skip('本机无 Ubuntu Sans Mono 可变字体')
    info = clockwork.font_option(str(variable), variable)['faces'][0]
    assert info['range'] == [100, 700]
    project = project_for()
    for key, weight in (('time', 655), ('date', 211)):
        widget_for(project['widgets'], key).update(font=str(variable), art={'weight': weight})
    config = bridge.config_for(project, {'name': '测试', 'width': 976, 'height': 596})
    (tmp_path/'assets').mkdir()
    clock = clockwork.build_clock(tmp_path, config, bridge.selected_clock_fonts({'type':'image'}, project))
    assert [clock['fonts'][key]['实际字重'] for key in ('时间', '日期')] == [655, 211]
    first = Image.open(tmp_path/'assets/clock_time_num_8.png').getchannel('A')
    config['时钟排版']['time']['art']['weight'] = 211
    clockwork.build_clock(tmp_path, config, bridge.selected_clock_fonts({'type':'image'}, project))
    second = Image.open(tmp_path/'assets/clock_time_num_8.png').getchannel('A')
    assert sum(first.getdata()) > sum(second.getdata())


def test_graphic_widgets_keep_dynamic_inputs_and_manifest_assets(tmp_path):
    project = project_for('battery','goal','weather')
    for key, mode in (('time','analog'),('battery','battery'),('goal','ring'),('weather','weather')):
        widget_for(project['widgets'],key)['graphic'] = {**clockwork.WIDGET_DATA['artDefaults']['graphic'],'mode':mode}
    widget_for(project['widgets'],'time')['seconds'] = True
    config = bridge.config_for(project,{'width':976,'height':596,'name':'测试机型'})
    (tmp_path/'assets').mkdir()
    clock = clockwork.build_clock(tmp_path,config,{role:(font_data(),{}) for role in clockwork.ROLES})
    assert all((tmp_path/name).is_file() for name in clock['assets'])
    rows = {row['key']:row for row in clock['rows']}
    values = clockwork.field_values(datetime(2026,12,1,15,30,45),{'bat':24,'goal':150,'wx':1,'temp':-5})
    assert clockwork.row_parts(rows['battery'],values)[1][0][0]=='assets/graphic_battery_24.png'
    assert clockwork.row_parts(rows['goal'],values)[1][0][0]=='assets/graphic_goal_100.png'
    assert [seg.get('f') for seg in rows['weather']['segments'] if 'f' in seg]==['wx','temp']
    layer = {'asset':'assets/base.png','x':488,'y':298,'w':976,'h':596,'motion':1,'rotation':0,'id':1}
    tree = ET.fromstring(converter.make_manifest(976,596,[layer],config,clock))
    assert tree.get('useVariableUpdater')=='Battery,DateTime.Second'
    for group in ('MiSteps','WeatherProvider'):
        assert tree.find(f"VariableBinders/ContentProviderBinder[@name='{group}']") is not None
    hand = tree.find("Group[@name='clock_time']/Image[@src='assets/analog_h.png']")
    assert evaluate(hand.get('rotation'),{'hour24':15,'minute':30})==105
    battery = tree.find("Group[@name='clock_battery']/Image")
    assert evaluate(battery.get('srcid'),{'battery_level':24})==24


def test_png_decoration_survives_hidden_widgets_and_scales_with_its_box(tmp_path):
    picture = tmp_path/'transparent.png'
    Image.new('RGBA',(12,6),'#FF331199').save(picture)
    project = project_for()
    project['showWidgets'] = False
    project['decorations'] = [{
        'id':'stamp','kind':'png','file':str(picture),'x':.5,'y':.5,'width':84,'height':84,'opacity':.65,
        'angle':0,'thickness':1,'color':'#000000','endColor':'#000000'}]
    (tmp_path/'scratch').mkdir()
    request = {'project':project,'theme':{'type':'image'},'cacheRoot':str(tmp_path/'cache'),'scratchRoot':str(tmp_path/'scratch')}
    config = bridge.config_for(project,{'width':976,'height':596,'name':'测试机型'})
    stage, clock = bridge.prepare_clock(request,config)
    assert not clock['rows']
    with Image.open(stage/clock['decorations'][0]['asset']) as image:
        assert image.size == (84,84)
        left,top,right,bottom = image.getchannel('A').point(lambda x:255 if x>100 else 0).getbbox()
        assert right-left == 84 and bottom-top == 42
    layer = {'asset':'assets/base.png','x':488,'y':298,'w':976,'h':596,'motion':1,'rotation':0,'id':1}
    tree = ET.fromstring(converter.make_manifest(976,596,[layer],config,clock))
    stamp = tree.find("Image[@src='assets/decoration_0.png']")
    assert stamp.get('alpha') == '166'
    assert tree.get('useVariableUpdater') == 'DateTime.Minute'


@pytest.mark.parametrize("loop,tap,volume", [(True, False, .4), (False, True, .6), (False, True, 0)])
def test_video_control_settings(loop,tap,volume):
    project = project_for()
    project["properties"]["__videoVolume"] = volume
    project["export"].update(videoLoop=loop, videoTap="mute" if tap else "none")
    config = bridge.config_for(project, {"width":976,"height":596,"name":"测试"})
    layer = dict(id=7,video="assets/wallpaper.mp4",asset="assets/poster.jpg",x=488,y=298,w=976,h=596,motion=1,rotation=0)
    tree = ET.fromstring(converter.make_manifest(976,596,[layer],config))
    cfg = tree.find(".//VideoCommand[@command='config']")
    assert cfg.get("loop") == str(int(loop))
    resume = tree.find("ExternalCommands/Trigger[@action='resume']")
    commands = resume.findall("VideoCommand")
    assert [c.get("command") for c in commands] == ["setVolume","play"]
    assert evaluate(commands[0].get("volume"), {"yc_muted":0}) == volume
    button = tree.find("Button/Triggers/Trigger[@action='up']")
    assert button.find("VariableCommand[@name='motion_ready']") is not None
    mute = button.find("VideoCommand")
    if tap and volume:
        assert mute.get("target") == "video_7"
        toggle = button.find("VariableCommand[@name='yc_muted']")
        for before,after in [(0,1),(1,0)]:
            assert evaluate(toggle.get("expression"),{"yc_muted":before}) == after
            assert evaluate(mute.get("volume"),{"yc_muted":after}) == (0 if after else volume)
    else:
        assert mute is None


def test_xray_package_matches_cover_and_tilt_without_widgets(tmp_path):
    picture = tmp_path/"cover.jpg"
    Image.new("RGB",(200,400),"red").save(picture)
    project = project_for()
    project["showWidgets"] = False
    project["decorations"] = [{"kind":"xray","file":str(picture),"opacity":1,"band":.3}]
    config = bridge.config_for(project, {"width":800,"height":480,"name":"测试"})
    req = {"theme":{"type":"image"},"project":project,"cacheRoot":tmp_path/"cache","scratchRoot":tmp_path}
    stage,clock = bridge.prepare_clock(req, config)
    base = Image.new("RGBA",(800,480),"blue")
    base.save(stage/"assets/base.png")
    layer = dict(id=1,asset="assets/base.png",image=base,x=400,y=240,w=800,h=480,motion=1,rotation=0)
    package,_ = converter.write_product(stage,800,480,[layer],config,"透视",[],[],{},"image",clock)
    with zipfile.ZipFile(package) as archive:
        assert archive.testzip() is None
        root = ET.fromstring(archive.read("manifest.xml"))
        with Image.open(BytesIO(archive.read("preview.jpg"))) as preview:
            assert preview.getpixel((10,240))[0] > 240
            assert preview.getpixel((400,240))[2] > 240
            assert preview.getpixel((790,240))[0] > 240
            assert preview.getpixel((490,330))[0] > 240  # 原方窗内的对角点应在圆外
            assert 90 < preview.getpixel((478,240))[0] < 165
        group, = root.findall("Group[@layered='true']")
        image,mask = group.findall("Image")
        assert image.get("src") in archive.namelist()
        assert mask.get("src") in archive.namelist()
        assert mask.get("xfermode") == "dst_out"
        for tilt in (-1,0,1):
            variables = {"view_width":800,"view_height":480,"move_x":tilt}
            assert evaluate(mask.get("x"),variables) == pytest.approx(280*(1+tilt))
            assert evaluate(mask.get("y"),variables) == 120
            assert evaluate(mask.get("w"),variables) == evaluate(mask.get("h"),variables) == 240
            assert image.get("x") == "0"


def test_tap_pauses_then_plays_and_resets_on_resume():
    project = project_for()
    project["export"]["videoTap"] = "pause"
    config = bridge.config_for(project, {"width":976,"height":596,"name":"测试"})
    layer = dict(id=3,video="assets/video.mp4",x=488,y=298,w=976,h=596,motion=1,rotation=0)
    tree = ET.fromstring(converter.make_manifest(976,596,[layer],config))
    click = tree.find("Button/Triggers/Trigger[@action='up']")
    toggle = click.find("VariableCommand[@name='yc_paused']")
    paused = 0
    for action in ["pause","play"]:
        paused = evaluate(toggle.get("expression"),{"yc_paused":paused})
        assert [command.get("command") for command in click.findall("VideoCommand")
                if evaluate(command.get("condition"),{"yc_paused":paused})] == [action]
    reset = tree.find("ExternalCommands/Trigger[@action='resume']/VariableCommand[@name='yc_paused']")
    assert reset.get("expression") == "0"


@pytest.mark.parametrize("packed",[False,True])
def test_auto_xray_uses_blend_texture_without_picker(tmp_path, packed):
    import struct
    obj = {"id":1,"image":"models/p.json","size":"800 480","origin":"410 240 0","effects":[
        {"file":"effects/xray/effect.json","visible":False,"passes":[{"textures":[None,"missing"]}]},
        {"file":"effects/xray/effect.json","passes":[{"textures":[None,"hidden.png","unused_sprite","mask.png"]}]}]}
    scene = {"general":{"orthogonalprojection":{"width":800,"height":480}},"objects":[obj]}
    files = {"scene.json":json.dumps(scene).encode(),"models/p.json":b'{"material":"materials/p.json"}',
             "materials/p.json":b'{"passes":[{"shader":"genericimage4","textures":["base.png"]}]}'}
    for name,color in [("base","blue"),("hidden","red"),("mask","#808080")]:
        pixels = BytesIO()
        Image.new("RGB",(80,48),color).save(pixels,"PNG")
        files["materials/"+name+".png"] = pixels.getvalue()
    folder = tmp_path/"source"
    folder.mkdir()
    if packed:
        source = folder/"scene.pkg"
        index = struct.pack("<I8sI",8,b"PKGV0003",len(files))
        data = b""
        for key,blob in files.items():
            index += struct.pack("<I",len(key))+key.encode()+struct.pack("<II",len(data),len(blob))
            data += blob
        source.write_bytes(index+data)
    else:
        source = folder/"scene.json"
        for key,blob in files.items():
            (folder/key).parent.mkdir(exist_ok=True)
            (folder/key).write_bytes(blob)
    project = project_for()
    project.update(showWidgets=False,decorations=[dict(kind="xray",auto=True,touch=True,band=.3,opacity=1)])
    project["framing"]["flip"] = True
    request = {"theme":{"type":"scene","source":str(source)},"project":project,"cacheRoot":tmp_path/"cache","scratchRoot":tmp_path}
    config = bridge.config_for(project, {"width":800,"height":480,"name":"测试"})
    stage,clock = bridge.prepare_clock(request,config)
    item, = clock["decorations"]
    assert item["placement"]["x"] == 390
    with Image.open(stage/item["asset"]) as result:
        assert result.getpixel((4,4)) == (255,0,0,128)
    base = Image.new("RGBA",(800,480),"blue")
    base.save(stage/"assets/base.png")
    layer = dict(id=1,asset="assets/base.png",image=base,x=400,y=240,w=800,h=480,motion=1,rotation=0)
    package,_ = converter.write_product(stage,800,480,[layer],config,"透视",[],[],{},"scene",clock)
    with zipfile.ZipFile(package) as archive:
        tree = ET.fromstring(archive.read("manifest.xml"))
        with Image.open(BytesIO(archive.read("preview.jpg"))) as cover:
            assert cover.getpixel((400,240))[2] > 240
        crop, = tree.findall("Group[@clip='true']")
        image = crop.find("Image")
        assert image.get("src") in archive.namelist()
        assert crop.get("layered") == "true"
        mask = crop.find("Image[@xfermode='dst_in']")
        assert mask.get("src") in clock["assets"]
        with Image.open(BytesIO(archive.read(mask.get("src")))) as bitmap:
            alpha = bitmap.getchannel("A")
            assert alpha.getpixel((256,256)) == 255
            assert alpha.getpixel((448,448)) == 0
            assert 117 < alpha.getpixel((422,256)) < 137
            assert alpha.getpixel((422,256)) == alpha.getpixel((256,422))
        for x,y,left,top in [(0,0,-120,-120),(450,250,330,130),(790,475,670,355)]:
            v = dict(view_width=800,view_height=480,touch_x=x,touch_y=y,yc_down=1,
                     scene_left=0,scene_top=0,scene_scale=1,move_x=0,move_y=0)
            assert evaluate(crop.get("visibility"),v)
            assert (evaluate(crop.get("x"),v),evaluate(crop.get("y"),v)) == (left,top)
            assert evaluate(image.get("x"),v)+left == 390
            assert evaluate(image.get("y"),v)+top == 240
            assert not evaluate(crop.get("visibility"),dict(v,yc_down=0))
    project["layers"] = {"1":{"visible":False}}
    with pytest.raises(ValueError,match="没有可读取"):
        bridge.prepare_clock(request,config)


@pytest.mark.parametrize("action",["mute","pause"])
def test_xray_drag_never_toggles_video(tmp_path,action):
    project = project_for()
    project["export"]["videoTap"] = action
    project["properties"]["__videoVolume"] = .7
    cover = tmp_path/"cover.png"
    Image.new("RGB",(32,32),"red").save(cover)
    project.update(showWidgets=False,decorations=[dict(kind="xray",touch=True,file=str(cover),band=.25,opacity=1)])
    config = bridge.config_for(project, {"width":800,"height":480,"name":"测试"})
    _,clock = bridge.prepare_clock({"theme":{"type":"image"},"project":project,"cacheRoot":tmp_path/"cache","scratchRoot":tmp_path},config)
    layer = dict(id=3,video="assets/video.mp4",x=400,y=240,w=800,h=480,motion=1,rotation=0)
    tree = ET.fromstring(converter.make_manifest(800,480,[layer],config,clock))
    triggers = tree.find("Button/Triggers")
    up = triggers.find("Trigger[@action='up']")
    assert up.find("VideoCommand") is not None
    assert triggers.find("Trigger[@action='up,cancel']/VariableCommand[@name='yc_down']").get("expression") == "0"
    v = dict(view_width=800,view_height=480,touch_begin_x=500,touch_begin_y=200,touch_x=500,touch_y=200,time_sys=1000)
    for cmd in triggers.find("Trigger[@action='down']"):
        v[cmd.get("name")] = evaluate(cmd.get("expression"),v)
    assert evaluate(up.get("condition"),v)
    assert not evaluate(up.get("condition"),dict(v,time_sys=1500))
    v["touch_y"] = 310
    assert not evaluate(up.get("condition"),v)
    watch = tree.find("Var[@name='yc_swipe']")
    v["yc_swipe"] = evaluate(watch.get("expression"),v)
    assert evaluate(watch.find("Trigger").get("condition"),v)
    v["yc_dragged"] = evaluate(watch.find("Trigger/VariableCommand").get("expression"),v)
    v["touch_y"] = 200
    assert not evaluate(up.get("condition"),v)
    mask = tree.find("Group[@layered='true']/Image[@xfermode='dst_out']")
    assert evaluate(mask.get("x"),v) == 400
    assert evaluate(mask.get("y"),v) == 100
    for down in (0,1):
        assert evaluate(mask.get("visibility"),dict(v,yc_down=down)) == down


def test_xray_feather_adjusts_falloff_without_moving_center():
    from 装饰图层 import radial_mask
    for feather in (.1,.7,1.):
        alpha = radial_mask(feather, 501).getchannel("A")
        row = [alpha.getpixel((x,250)) for x in range(250,501)]
        assert row[0] == 255 and row[-1] == 0
        assert row == sorted(row,reverse=True)
        assert row[125] == pytest.approx({.1:255,.7:205,1.:128}[feather],abs=2)


@pytest.mark.parametrize("day,night", [(540,1200),(1320,360)])
def test_text_cycle_uses_real_24h_and_preserves_originals(tmp_path,day,night):
    font = tmp_path/"font.ttf"
    font.write_bytes(font_data())
    project = project_for("text","battery")
    project["textCycle"] = dict(enabled=True,day=day,night=night,dayColor="#000000",nightColor="#ffffff")
    for w in project["widgets"]:
        w.update(font=str(font),color="#abcd00")
    widget_for(project["widgets"],"text").update(text="HI")
    widget_for(project["widgets"],"time").update(hourFormat="12")
    widget_for(project["widgets"],"battery").update(graphic={"mode":"bar"})
    request={"theme":{"type":"image"},"project":project,"cacheRoot":tmp_path/"cache","scratchRoot":tmp_path}
    config=bridge.config_for(project,dict(width=976,height=596,name="test"))
    stage,clock = bridge.prepare_clock(request,config)
    row = next(row for row in clock["rows"] if row["key"]=="text")
    name = row["segments"][0]["asset"]
    for file,rgb in [(name,(255,255,255)),(clockwork.day_asset(name),(0,0,0))]:
        assert file in clock["assets"]
        with Image.open(stage/file) as glyph:
            assert any(pixel[:3]==rgb and pixel[3]>240 for pixel in glyph.getdata())
    for time,color in [(day,(0,0,0)),(night,(255,255,255))]:
        image=Image.new("RGBA",(976,596))
        clockwork.draw_clock(image,stage,{**clock,"rows":[row]},488,298,1,{"h":time//60,"m":time%60})
        assert any(pixel[:3]==color and pixel[3]>245 for pixel in image.getdata())
    assert not any("day_graphic_" in a for a in clock["assets"])
    base = Image.new("RGBA",(976,596),"blue")
    base.save(stage/"assets/base.png")
    layer = dict(id=1,asset="assets/base.png",image=base,x=488,y=298,w=976,h=596,motion=1,rotation=0)
    package,_=converter.write_product(stage,976,596,[layer],config,"test",[],[],{},"image",clock)
    with zipfile.ZipFile(package) as archive:
        tree=ET.fromstring(archive.read("manifest.xml"))
        rule=tree.find("Var[@name='yc_ink_day']").get("expression")
        for minute in range(1440):
            expected=(minute-day)%1440 < (night-day)%1440
            assert evaluate(rule,dict(hour24=minute//60,minute=minute%60)) == expected
            assert clockwork.daytime(clock["textCycle"],minute) == expected
        for key in ("week","date","time","text"):
            line=tree.find(f"Group[@name='clock_{key}']")
            dark,light=line.findall("Group")
            assert dark.get("visibility")=="eq(#yc_ink_day,0)" and light.get("visibility")=="#yc_ink_day"
            for a,b in zip(dark,light,strict=True):
                assert clockwork.day_asset(a.get("src"))==b.get("src")
                assert a.get("srcid")==b.get("srcid")
                src=b.get("src")
                assert (src[:-4]+"_0.png" if b.get("srcid") else src) in archive.namelist()
        assert not tree.findall("Group[@name='clock_battery']/Group")
    project["textCycle"]["enabled"]=False
    _,static=bridge.prepare_clock(request,bridge.config_for(project,dict(width=976,height=596,name="test")))
    assert "textCycle" not in static
    assert not any("assets/day_" in f for f in static["assets"])
    assert all(w["color"]=="#abcd00" for w in project["widgets"])


def test_scan_detects_effects_ignores_clock_and_survives_bad_scene(tmp_path):
    source=tmp_path/"scene.json"
    base={"id":1,"name":"背景","image":"models/test.json","effects":[
        {"file":"effects/xray/effect.json","passes":[{"textures":[None,"hidden","particle/halo"]}]},
        {"file":"effects/blend/effect.json","passes":[{"textures":[None,"白天","黄昏"],
          "constantshadervalues":{"multiply":{"script":"const START_HOUR = 10; const END_HOUR = 17; return engine.timeOfDay;"},
          "multiply2":{"script":"const START_HOUR=17; const END_HOUR=20; return engine.timeOfDay;"}}}]}]}
    scene={"general":{"orthogonalprojection":{"width":200,"height":100}},"objects":[base,
      {"id":2,"text":{"script":"return new Date().getHours();","value":"08:30"}}]}
    source.write_text(json.dumps(scene),encoding="utf8")
    theme={"source":str(source),"id":"ok"}
    features=bridge.scan_features([{"id":"bad","source":str(tmp_path/"bad.pkg")},theme])
    assert features["bad"]["unknown"]
    assert features["ok"]["xray"]==[dict(id="1",name="背景",texture="hidden")]
    assert len(features["ok"]["time"])==1
    assert features["ok"]["schedule"]==dict(day=600,night=1200)
    (tmp_path/"project.json").write_text(json.dumps({"general":{"properties":{
        "daytime":{"type":"textinput","value":"9"},"nighttime":{"type":"textinput","value":"20:30"}}}}),encoding="utf8")
    assert bridge.scene_features(theme)["schedule"]==dict(day=540,night=1230,keys={"day":"daytime","night":"nighttime"})
    base["effects"]=[]
    base["visible"]={"script":"// engine.timeOfDay\nreturn true;"}
    source.write_text(json.dumps(scene),encoding="utf8")
    assert bridge.scene_features(theme)==dict(time=[],xray=[])


def test_feature_stream_and_early_detail_share_original_scene(tmp_path, monkeypatch, capsys):
    source = tmp_path / "scene.json"
    scene = {"general": {"orthogonalprojection": {"width": 200, "height": 100}},
             "objects": [{"id": 1, "name": "昼夜", "visible": {"value": True, "script": "return engine.timeOfDay > 0.5;"}}]}
    source.write_text(json.dumps(scene), encoding="utf-8")
    theme = {"id": "a", "type": "scene", "source": str(source)}
    # 强制第一项跨过推送间隔，第二项随最终结果返回。
    ticks = iter([0, .26, .26, .3])
    with monkeypatch.context() as clock:
        clock.setattr(bridge.time, "monotonic", lambda: next(ticks))
        last = bridge.scan_features([theme, {**theme, "id": "b"}], stream=True)
    progress = json.loads(capsys.readouterr().out)
    assert progress == {"event": "progress", "features": {"a": last["b"]}}
    assert set(last) == {"b"} and last["b"]["time"][0]["name"] == "昼夜"

    read = bridge.converter.read_scene
    calls = []

    def counted(file):
        calls.append(file)
        return read(file)

    monkeypatch.setattr(bridge.converter, "read_scene", counted)
    detail = bridge.inspect_theme({"theme": theme, "detectFeatures": True})
    assert calls == [source]
    assert detail["scriptInput"]["scene"] == scene
    assert detail["detectedFeatures"] == last["b"]


@pytest.mark.parametrize("enabled", [True, False])
def test_ambient_export_and_preview(tmp_path,enabled):
    project=project_for()
    project.update(showWidgets=False,widgets=[])
    project["export"]["aon"]=enabled
    config=bridge.config_for(project,{"width":976,"height":596,"safeLeft":296/976,"name":"测试"})
    image=tmp_path/"source.png"
    Image.new("RGB",(48,32),"cyan").save(image)
    package,_=converter.convert(image,tmp_path/"output",config,no_clock=True)
    with zipfile.ZipFile(package) as z:
        assert json.loads(z.read("metadata.mrm"))["supportAon"] is enabled
        root=ET.fromstring(z.read("manifest.xml"))
        assert (root.find("./Group[@name='yc_idle']/DateTime") is not None) is enabled
        assert (root.find("./ExternalCommands/Trigger[@action='enterAod']") is not None) is enabled
        if enabled:
            assert root.find("./Group[@name='yc_screen']/Button") is not None
            assert root.find("./Group[@name='yc_idle']/DateTime").get("format")=="HH:mm"
            assert root.find("./Group[@name='yc_idle']/Button") is None
    assert json.loads((package.parent/"配置.json").read_text(encoding="utf-8"))["息屏时钟"] is enabled


def test_ambient_video_guards_pause_and_time_selection():
    config={**converter.DEFAULTS,"息屏时钟":True,"视频轻触":"pause","时制":"12","帧率":24}
    layers=[dict(id=i,video=f"assets/{i}.mp4",asset="assets/poster.jpg",x=488,y=298,w=976,h=596,
                 motion=1,rotation=0,time=[[0,i],[1440,i]]) for i in (0,1)]
    tree=ET.fromstring(converter.make_manifest(976,596,layers,config))
    assert tree.find("./Group[@name='yc_idle']/DateTime").get("format")=="hh:mm"
    for action in ["enterAod","pause"]:
        trigger=tree.find(f"ExternalCommands/Trigger[@action='{action}']")
        assert trigger.find("FrameRateCommand").get("rate")=="0"
        assert len(trigger.findall("VideoCommand[@command='pause']"))==2
    for action in ["exitAod","resume"]:
        trigger=tree.find(f"ExternalCommands/Trigger[@action='{action}']")
        assert trigger.find("FrameRateCommand").get("rate")=="24"
        assert len(trigger.findall("VideoCommand[@command='play']"))==2
        assert all("gt(" in cmd.get("condition") for cmd in trigger.findall("VideoCommand[@command='play']"))
    for play in tree.findall(".//VideoCommand[@command='play']"):
        assert all(name in play.get("condition") for name in ("#yc_aod","#yc_suspended","#yc_paused"))
