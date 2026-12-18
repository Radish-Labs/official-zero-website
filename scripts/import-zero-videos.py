"""Build a validated public-channel snapshot from yt-dlp flat playlist JSON, optionally enriched with the official RSS feed.

Source: yt-dlp --flat-playlist --extractor-args youtube:lang=id --dump-single-json https://www.youtube.com/playlist?list=UUZcHOM0DO1k5tt66QyHo9qg
Pass the results as files: python scripts/import-zero-videos.py uploads-id.json uploads-en.json [videos.xml] [shorts.json].
Use the default English extraction for the second file: localized abbreviations such as “rb” are not reliably parsed.
Newest is playlist order; view counts are the numbers published for the snapshot.
"""
import json, re, sys
from datetime import datetime, timezone
from pathlib import Path
from xml.etree import ElementTree as ET

CHANNEL = 'UCZcHOM0DO1k5tt66QyHo9qg'
PLAYLIST = 'UUZcHOM0DO1k5tt66QyHo9qg'
ROOT = Path(__file__).resolve().parent.parent
source = json.loads(Path(sys.argv[1]).read_text())
entries = source['entries']
ids = [item.get('id') for item in entries]
assert source['id'] == PLAYLIST and source['channel_id'] == CHANNEL
assert source['playlist_count'] == len(entries) == len(set(ids)) > 0, 'Incomplete or duplicate snapshot'
assert all(item.get('channel_id') == CHANNEL and re.fullmatch(r'[A-Za-z0-9_-]{11}', item['id']) for item in entries)

counts_source = json.loads(Path(sys.argv[2]).read_text())
assert counts_source['id'] == PLAYLIST and counts_source['channel_id'] == CHANNEL
assert ids == [row['id'] for row in counts_source['entries']], 'Localized snapshots disagree on the uploads'
metrics = {row['id']: row for row in counts_source['entries']}

def compact(text):
    return re.sub(r'\s+', ' ', text).strip()

HI_TAGS = r'#[\w]+'
def strip_tags(text):
    return compact(re.sub(HI_TAGS, '', text)).rstrip(' |.·-')

rss = {}
if len(sys.argv) > 3:
    ns = {'a': 'http://www.w3.org/2005/Atom', 'yt': 'http://www.youtube.com/xml/schemas/2015', 'media':'http://search.yahoo.com/mrss/'}
    root = ET.parse(sys.argv[3]).getroot()
    assert root.findtext('yt:channelId', namespaces=ns) in (CHANNEL, CHANNEL[2:])
    for e in root.findall('a:entry', ns):
        vid = e.findtext('yt:videoId', namespaces=ns)
        stamp = e.findtext('a:published', namespaces=ns)
        count = e.find('media:group/media:community/media:statistics', ns)
        rss[vid] = (stamp, count.get('views') if count is not None else None, e.findtext('media:group/media:description', default='', namespaces=ns))

shorts = set()
if len(sys.argv) > 4:
    short_data = json.loads(Path(sys.argv[4]).read_text())
    assert short_data['channel_id'] == CHANNEL
    shorts = {v['id'] for v in short_data['entries']}
    assert shorts <= set(ids), 'Shorts must belong to the uploads snapshot'

editorial = {
 'q31ZNvUymoA': 'Bang Zero meracik es teh dengan mint dan lemon. Tonton cara meraciknya dari awal sampai siap disajikan.',
 'bfbs8nuAeLM': 'Bang Zero makan lima rambutan. Pada tes pribadinya, sensor mencatat 77 mg/dL saat selesai makan dan 97 mg/dL 20 menit kemudian.',
 '6qMTgKvtpsA': 'Lihat Bang Zero membuat es teh stroberi dalam video resep singkat dari dapur ZERO.',
 'nLtZ5mroPCE': 'Bang Zero menunjukkan cara meracik mocktail dengan sirup serat.',
 'j4u_tEgGz0I': 'Bang Zero mencoba Kopi Kapal Api lalu memperlihatkan catatan sensor CGM dari tes pribadinya.',
 'nFG5mGrHT6c': 'Dalam video ini, Bang Zero melihat apa yang tercatat di sensornya setelah minum Chocolatos.'
}
drink = r'\b(kopi|coffeemix|coffee|tea|teh|milk|susu|jus|juice|sprite|cola|boba|minuman|isotonik|latte|yakult|energy drink|soda|lemonade|sereh|beer|bir|sirup|jakult|larutan|sachet|chocolatos|smoothies?|wedang|c1000|pocari|hydro coco)\b'
def categorize(title, raw, vid):
    t = title.lower()
    raw = raw.lower()
    if re.search(r'\b(resep|recipe|racikan|cara (?:buat|bikin|membuat|meracik)|mocktail)\b', t) or '#resepminuman' in raw:
        return 'recipes'
    if re.search(r'packing|behind the scenes|di balik layar|#behindthescenes|#umkmindonesia', t+' '+raw):
        return 'behind'
    if re.search(r'(?:gula darah|blood sugar|tes|cgm)', t) and (
         re.search(drink, t) or re.search(r'\b(dan|&|vs) gula darah\b|\b(makan|setelah makan|habis makan|cemilan|camilan|makanan|porsi|uji makan)\b', t)):
        return 'drink-tests' if re.search(drink, t) else 'food-tests'
    if vid == 'bfbs8nuAeLM':
        return 'food-tests'
    if re.search(r'\b(?:zero (?:drops|syrup|sachet|fiber)|zfit|produk zero|launch|kemasan baru)\b|#zerosachet', t+' '+raw):
        return 'products'
    if re.search(r'\b(diabetes|gula darah|glukosa|cgm|hba1c|insulin|diet|karbo|karnivora|metabolisme|olahraga|pencernaan|stevia|sukralose|qna|gizi|serat|fasting|prediabetes)\b', t):
        return 'education'
    return 'other'

videos=[]
for e in entries:
    vid = e['id']
    title = strip_tags(e['title']) or compact(e['title'])
    date, exact, caption = rss.get(vid, (None,None,''))
    try:
        views = int(exact) if exact is not None else int(metrics[vid]['view_count'])
    except (TypeError, ValueError, KeyError):
        views = None
    desc = editorial.get(vid) or strip_tags(caption)
    # Keep metadata to a useful excerpt; never make up upload dates or quote tags as a synopsis.
    if len(desc) > 300:
        desc = desc[:299].rsplit(' ',1)[0] + '…'
    # Localized clocks use a period, and some extractors misread 1.46 as a decimal.
    # The second snapshot's standard clock is already parsed to integer seconds.
    duration = metrics[vid].get('duration')
    if type(duration) is not int or duration <= 0:
        duration = None
    v={'id':vid, 'title':title, 'topic':categorize(title,e['title'],vid),
       'views': views, 'duration':duration}
    if vid in shorts:
        v['short']=True
    if desc:
        v['description']=desc
    if date:
        datetime.fromisoformat(date)
        v['published']=date
    videos.append(v)
snapshot={'channelId':CHANNEL,'sourceCount':len(videos),'asOf':datetime.now(timezone.utc).date().isoformat(),'videos':videos}
(ROOT/'data'/'zero-videos.json').write_text(json.dumps(snapshot,ensure_ascii=False,indent=2)+'\n')
print(f'Imported {len(videos)} public videos, {sum(bool(v.get("published")) for v in videos)} dates from official RSS.')
