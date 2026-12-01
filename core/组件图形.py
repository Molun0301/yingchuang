"""生成图形组件共用的透明素材。背屏只按系统值选图或旋转指针。"""
import math

from PIL import Image, ImageColor, ImageDraw


def meter_row(stage, key, mode, size, color):
    w, h = {"battery": (round(size*1.75), round(size*.8)), "bar": (round(size*2.5), round(size*.38)),
            "ring": (round(size*2), round(size*2))}[mode]
    width, height = w*2, h*2
    solid = (*ImageColor.getrgb(color), 255)
    track = (*solid[:3], 75)
    weight = max(2, round(height*.15))
    files = []
    for value in range(101):
        bitmap = Image.new("RGBA",(width,height))
        draw = ImageDraw.Draw(bitmap)
        if mode == "ring":
            box = (1,1,width-2,height-2)
            draw.arc(box,0,360,fill=track,width=weight)
            if value: draw.arc(box,-90,-90+value*3.6,fill=solid,width=weight)
        elif mode == "battery":
            terminal = max(2,round(width*.11))
            body = width-terminal
            gap = max(1,round(weight*.55))
            draw.rounded_rectangle((0,0,body-1,height-1),radius=weight,outline=solid,width=gap)
            draw.rectangle((body+1,height//3,width-1,height-height//3),fill=solid)
            fill_width = round((body-4*gap)*value/100)
            if fill_width: draw.rectangle((2*gap,2*gap,2*gap+fill_width-1,height-2*gap-1),fill=solid)
        else:
            draw.rounded_rectangle((0,0,width-1,height-1),radius=height/2,fill=track)
            fill_width = round(width*value/100)
            if fill_width: draw.rounded_rectangle((0,0,fill_width-1,height-1),radius=min(height,fill_width)/2,fill=solid)
        file = f"assets/graphic_{key}_{value}.png"
        bitmap.save(stage/file,compress_level=1)
        files.append(file)
    return {"key":key,"w":w,"h":h,"visual":{
        "kind":"meter","field":"goal" if mode=="ring" else "bat",
        "src":f"assets/graphic_{key}.png","assets":files}},files


def analog_row(stage, size, color, style, seconds):
    length = size*2
    width = length*2
    center = width/2
    solid = (*ImageColor.getrgb(color), 255)
    weight = max(2, round(width*.018))
    base = Image.new("RGBA",(width,width))
    draw = ImageDraw.Draw(base)
    if style["dial"] != "none":
        ring = (weight,weight,width-weight-1,width-weight-1)
        if style["dial"]=="solid": draw.ellipse(ring,fill=(*solid[:3],55))
        draw.ellipse(ring,outline=solid,width=weight)
    count = {"none":0,"hour":12,"minute":60}[style["ticks"]]
    for index in range(count):
        angle = index*math.tau/count
        radius = width*.445
        depth = width*(.045 if index%(count//12)==0 else .022)
        dx,dy = math.sin(angle),-math.cos(angle)
        draw.line((center+dx*radius,center+dy*radius,center+dx*(radius-depth),center+dy*(radius-depth)),fill=solid,width=weight)
    files = ["assets/analog_dial.png"]
    base.save(stage/files[0],compress_level=1)
    hands = ["h","m",*(["s"] if seconds else [])]
    for index,field in enumerate(hands):
        hand = Image.new("RGBA",base.size)
        draw = ImageDraw.Draw(hand)
        thick = max(2,round(width*(.009 if style["hands"]=="slim" else (.025,.015,.008)[index])))
        reach = width*(.235,.337,.398)[index]
        draw.line((center,center+width*.046,center,center-reach),fill=solid,width=thick)
        draw.ellipse((center-weight,center-weight,center+weight,center+weight),fill=solid)
        file = f"assets/analog_{field}.png"
        hand.save(stage/file,compress_level=1)
        files.append(file)
    return {"key":"time","w":length,"h":length,"visual":{"kind":"analog","assets":files,"hands":hands}},files


def hand_angle(field, values):
    if field=="h": return (values["h"]%12 + values["m"]/60)*30
    return values[field]*6


HAND_EXPRESSIONS = {"h":"(#hour24%12+#minute/60)*30","m":"#minute*6","s":"#second*6"}


def weather_icon(stage, path, code, width, height, pad, color):
    scale = 3
    image = Image.new("RGBA",((width+2*pad)*scale,(height+2*pad)*scale))
    draw = ImageDraw.Draw(image)
    diameter = (min(width,height)-2)*scale
    x = (image.width-diameter)/2
    y = (image.height-diameter)/2
    def box(*coords):
        return [origin+value*diameter for value,origin in zip(coords,(x,y,x,y))]
    def line(points):
        draw.line(box(*points),fill=color,width=max(2,round(diameter*.06)))
    cloudy = code in (1,2)
    snow = 12<=code<=17 or code in (22,25)
    rain = 4<=code<=11
    mist = code == 3 or 18<=code<=21 or code in (23,24)
    if code in (0,1):
        sun = (.28,.04,.70,.46) if cloudy else (.24,.24,.76,.76)
        draw.ellipse(box(*sun),outline=color,width=max(2,round(diameter*.075)))
        if not cloudy:
            for index in range(8):
                a = index*math.tau/8
                dx,dy = math.sin(a),math.cos(a)
                line((.5+dx*.34,.5+dy*.34,.5+dx*.46,.5+dy*.46))
    if cloudy or snow or rain:
        draw.ellipse(box(.12,.30,.52,.66),fill=color)
        draw.ellipse(box(.34,.20,.76,.64),fill=color)
        draw.ellipse(box(.58,.35,.88,.66),fill=color)
        draw.rectangle(box(.26,.48,.74,.65),fill=color)
    if rain:
        if code==7:
            draw.polygon([tuple(box(.46,.70)),tuple(box(.65,.70)),tuple(box(.50,.84)),tuple(box(.60,.84)),tuple(box(.36,.99))],fill=color)
        else:
            for dx in (.28,.51,.74): line((dx,.73,dx-.1,.94))
    if snow:
        for dx in (.27,.5,.73):
            draw.ellipse(box(dx-.04,.81,dx+.04,.89),fill=color)
    if mist:
        for row in (.35,.53,.71): line((.16,row,.84,row))
    if code==26: line((.25,.52,.75,.52))
    image.save(stage/path,compress_level=1)
