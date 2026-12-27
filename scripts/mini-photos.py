"""Publish only the existing card cover references, never prices or supplier data."""
import json,re
from pathlib import Path
web=Path(__file__).resolve().parents[1]/'public'
base=web/'hybrid-products'
index=json.loads((base/'bot-index.json').read_text())
photos={}
for catalog in base.glob('*-cards.json'):
    cards=json.loads(catalog.read_text()).get('byId',{})
    for k,row in cards.items():
        name=row.get('name','')
        url=row.get('cover','')
        if not name or not re.fullmatch(r'assets/product-images/[a-zA-Z0-9._-]+',url) or not (web/url).is_file():continue
        key=re.sub('[^0-9a-zа-я]+',' ',name.lower().replace('ё','е')).strip()
        photos.setdefault(key,url.split('/')[-1])
(web/'assets/mini/photos.json').write_text(json.dumps(photos,ensure_ascii=False,separators=(',',':')))
print(len(photos),'product names')
