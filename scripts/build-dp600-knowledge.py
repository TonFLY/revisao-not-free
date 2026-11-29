#!/usr/bin/env python3
"""Create a reproducible public Microsoft Learn snapshot; no accounts or AI calls.

The explicit DP-600 curriculum is the crawl boundary. Full article text is kept;
navigation/front matter is separated, never AI-summarized. Failed pages are
reported, not invented. Run manually to refresh and review the resulting diff.
"""
import argparse
import concurrent.futures
import hashlib
import gzip
import html
import json
import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PATHS = ['explore-analytics-data-stores', 'design-transform-analytics-data',
         'design-manage-semantic-models-fabric', 'prepare-ai-ready-analytics-data',
         'secure-govern-analytics-data']
GUIDE = 'https://learn.microsoft.com/en-us/credentials/certifications/resources/study-guides/dp-600'
ALLOWED = re.compile(r'^/en-us/(?:fabric/|power-bi/|dax/|kusto/query/|sql/|power-query/|analysis-services/|training/(?:paths|modules)/|credentials/certifications/resources/study-guides/dp-600)')

def canonical(url, base=GUIDE):
    u = urllib.parse.urlsplit(urllib.parse.urljoin(base, html.unescape(url)))
    if u.scheme != 'https' or u.hostname != 'learn.microsoft.com' or u.username or u.password or u.port:
        return None
    path = u.path
    if not re.match(r'^/[a-z]{2}-[a-z]{2}/', path): path = '/en-us' + path
    if not ALLOWED.match(path): return None
    query='?view=fabric' if path.startswith('/en-us/sql/') and urllib.parse.parse_qs(u.query).get('view')==['fabric'] else ''
    return 'https://learn.microsoft.com' + path.rstrip('/')+query

def links(text, base):
    candidates = re.findall(r'(?:href|data-href)=["\']([^"\']+)', text)
    candidates += re.findall(r'\]\(([^\s)]+)', text)
    return sorted(set(v for u in candidates if (v := canonical(u, base))))

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--cache', default='/tmp/dp600-learn-cache')
    parser.add_argument('--workers', type=int, default=8)
    parser.add_argument('--seed', default=str(ROOT / 'knowledge/dp600-seeds.json'))
    args = parser.parse_args()
    cache = Path(args.cache); cache.mkdir(parents=True, exist_ok=True)
    collected, failures, groups = {}, {}, {}
    def get(url, markup=False):
        key = hashlib.sha256((url + str(markup)).encode()).hexdigest()
        path = cache / (key + '.json')
        if path.exists(): return json.loads(path.read_text())
        target = url + ('' if markup else ('&' if '?' in url else '?')+'accept=text/markdown')
        req = urllib.request.Request(target, headers={'Accept': 'text/html' if markup else 'text/markdown', 'User-Agent': 'DP600-Study-Snapshot/1.0'})
        with urllib.request.urlopen(req, timeout=20) as r:
            final = canonical(r.url)
            if not final: raise ValueError('Non-documentation redirect')
            raw = r.read(1500001)
            if len(raw)>1500000: raise ValueError('Article exceeds size limit')
            result = {'url': final, 'text': raw.decode('utf-8'), 'downloaded_at': datetime.now(timezone.utc).isoformat()}
        path.write_text(json.dumps(result, ensure_ascii=False))
        return result
    def batch(urls, kind):
        pending = sorted(set(urls)-set(collected))
        if not pending: return
        print(f'{kind}: downloading {len(pending)} pages', flush=True)
        def one(url):
            try:
                r=get(url)
                front=re.match(r'^---\r?\n([\s\S]*?)\r?\n---\r?\n', r['text'])
                meta=front[1] if front else ''
                text=(r['text'][front.end():] if front else r['text']).replace('\r\n','\n').strip()
                title=re.search(r'^title:\s*(.+)$',meta,re.M) or re.search(r'^#\s+(.+)$',text,re.M)
                if not title or not re.search(r'^#\s',text,re.M) or len(text)<100: raise ValueError('Not a Markdown article')
                field=lambda name: (m[1].strip().strip('\'"') if (m:=re.search(r'^'+name+r':\s*(.+)$',meta,re.M)) else None)
                article={'url':r['url'],'aliases':[url] if url!=r['url'] else [],'title':title[1].strip().strip('\'"'),
                         'text':text,'snapshot_at':r['downloaded_at'],'updated_at':field('updated_at'),
                         'author':field('author'),'source_repository_url':field('original_content_git_url'),
                         'content_sha256':hashlib.sha256(text.encode()).hexdigest(),'kind':kind}
                return url,article,None
            except Exception as e: return url,None,f'{type(e).__name__}: {e}'
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
            for i,(url,article,error) in enumerate(ex.map(one,pending),1):
                if error: failures[url]=error
                else: collected[url]=article; failures.pop(url,None)
                if i%25==0 or i==len(pending): print(f'{kind}: {i}/{len(pending)}, saved {len(collected)}, failures {len(failures)}',flush=True)
    batch([GUIDE]+['https://learn.microsoft.com/en-us/training/paths/'+p for p in PATHS],'curriculum')
    def discover(url):
        try:
            page=get(url+'/',True)
            return url,links(page['text'],url+'/'),None
        except Exception as e: return url,[],str(e)
    modules=[]
    path_urls=['https://learn.microsoft.com/en-us/training/paths/'+slug for slug in PATHS]
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
        for url,found,error in ex.map(discover,path_urls):
            if error: failures[url]=error
            found=[u for u in found if '/training/modules/' in u]
            groups[url.rsplit('/',1)[-1]]=found;modules+=found
    batch(modules,'module')
    units=[]
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
        for url,found,error in ex.map(discover,sorted(set(modules))):
            if error: failures[url+'/']=error
            units += [u for u in found if u.startswith(url.rstrip('/')+'/')]
    batch(units,'unit')
    seed=json.loads(Path(args.seed).read_text())
    batch([canonical(u) for u in seed['urls'] if canonical(u)],'reference')
    # All first-level technical references linked from curriculum units, but no
    # recursive crawl of the entire Fabric/SQL/DAX documentation estate.
    refs=[]
    for a in collected.values():
        if a['kind']=='unit': refs += [u for u in links(a['text'],a['url']) if '/training/' not in u]
    batch(refs,'linked-reference')
    # Canonical redirects may create aliases. Keep one copy per published URL.
    unique={}
    for requested,a in collected.items():
        if a['url'] in unique:
            unique[a['url']]['aliases']=sorted(set(unique[a['url']]['aliases']+[requested]+a['aliases']))
        else: unique[a['url']]=a
    articles=sorted(unique.values(),key=lambda a:a['url'])
    corpus={'version':1,'exam':'DP-600','built_at':datetime.now(timezone.utc).isoformat(),
            'study_guide_url':GUIDE,'scope':'Official DP-600 guide, five learning paths and their public modules/units, explicit technical references, and first-level references linked from units. Not an exhaustive mirror of all Microsoft documentation.',
            'license':'CC-BY-4.0','attribution':'Microsoft and Microsoft Learn contributors. Text retained in original language. Front matter separated; navigation excluded. Images are linked, not downloaded. No Microsoft endorsement.',
            'learning_paths':groups,'articles':articles}
    out=ROOT/'knowledge';out.mkdir(exist_ok=True)
    payload=(json.dumps(corpus,ensure_ascii=False,separators=(',',':'))+'\n').encode()
    (out/'dp600-corpus.json.gz').write_bytes(gzip.compress(payload,compresslevel=9,mtime=0))
    report={'built_at':corpus['built_at'],'articles':len(articles),'characters':sum(len(a['text']) for a in articles),'learning_paths':groups,'failures':failures,'seed_groups':seed.get('groups',{}),'corpus_sha256':hashlib.sha256(payload).hexdigest()}
    (out/'dp600-manifest.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({k:report[k] for k in ['articles','characters']}), 'failures',len(failures),flush=True)

if __name__=='__main__': main()
