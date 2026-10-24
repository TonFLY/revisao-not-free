"""Import only missing reviewed items into Wellington DP-300; dry-run by default."""
import argparse
import json
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
BASE = 'https://revisao-umqs.vercel.app'
SCOPE = '?uid=wellington&exam=DP-300'
PACK = json.loads((HERE/'questions.json').read_text(encoding='utf-8'))
SELECTION = json.loads((HERE/'selection.json').read_text(encoding='utf-8'))

def read_questions():
    with urllib.request.urlopen(BASE+'/api/questions'+SCOPE+'&origin=all', timeout=35) as response:
        rows = json.load(response)
    if not isinstance(rows, list) or not rows:
        raise RuntimeError('Expected the existing Wellington question bank.')
    if any(q.get('user_id') != 'wellington' or q.get('exam') != 'DP-300' for q in rows):
        raise RuntimeError('Profile/exam mismatch. No import performed.')
    if len({q['id'] for q in rows}) != len(rows):
        raise RuntimeError('Duplicate question IDs. No import performed.')
    return rows

def key(q):
    return q.get('source_name', '').split('|')[-1].strip()

def same_content(a, b):
    fields = ['question','option_a','option_b','option_c','option_d','correct','topic','memory_rule']
    return all(a.get(field) == b.get(field) for field in fields)

def main():
    args = argparse.ArgumentParser()
    args.add_argument('--apply', action='store_true')
    apply = args.parse_args().apply
    before = read_questions()
    by_key = {}
    for q in before:
        k = key(q)
        if k:
            by_key.setdefault(k, []).append(q)
    missing = []
    for q in PACK['questions']:
        if q.get('exam') != 'DP-300' or q.get('status') != 'pendente' or 'id' in q or 'user_id' in q:
            raise RuntimeError('Unexpected import payload. No import performed.')
        found = by_key.get(key(q), [])
        if found and (len(found) != 1 or not same_content(q, found[0])):
            raise RuntimeError('Existing key has different content or duplicates: '+key(q))
        if not found:
            # Also guard against an identical stem imported under another provenance key.
            if any(old['question'].strip() == q['question'].strip() for old in before):
                raise RuntimeError('Question already exists under another key: '+key(q))
            missing.append(q)
    result = dict(profile='wellington', exam='DP-300', before=len(before), prepared=PACK['total'],
                  missing=len(missing), already_present=PACK['total']-len(missing), applied=apply)
    if not apply:
        print(json.dumps(result, ensure_ascii=False));return
    (HERE.parents[2]/'revisao-pre-import.json').write_text(
        json.dumps(before,ensure_ascii=False),encoding='utf-8')
    if missing:
        request = urllib.request.Request(BASE+'/api/questions/import'+SCOPE,
            data=json.dumps({'questions':missing},ensure_ascii=False).encode(),
            headers={'Content-Type':'application/json'},method='POST')
        # Never retry the POST automatically. If the response is lost, re-read by stable keys.
        try:
            with urllib.request.urlopen(request,timeout=45) as response:
                result['response'] = json.load(response)
        except Exception as error:
            result['post_response_error'] = str(error)
    after = read_questions()
    after_by_id = {q['id']:q for q in after}
    missing_keys = [key(q) for q in PACK['questions'] if sum(key(row)==key(q) for row in after) != 1]
    if missing_keys:
        raise RuntimeError('Import not fully verified; do not repeat without inspection: '+str(missing_keys))
    existing_preserved = all(after_by_id.get(q['id']) == q for q in before)
    if not existing_preserved:
        raise RuntimeError('Existing records changed concurrently; inspect before continuing.')
    selected_keys = set(SELECTION['collections'][1]['keys'])
    selected = [q for q in after if key(q) in selected_keys]
    assert len(selected)==70 and len({key(q) for q in selected})==70
    dmv_keys=set(SELECTION['collections'][0]['keys'])
    assert sum(key(q) in dmv_keys for q in after)==35
    result.update(after=len(after),inserted=len(after)-len(before),existing_records_preserved=existing_preserved,
                  collection_counts={'dmvs':35,'reta_final':70},
                  verified_at=datetime.now(timezone.utc).isoformat(),
                  imported_ids=[q['id'] for q in after if q['id'] not in {r['id'] for r in before}])
    (HERE/'import-result.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(result,ensure_ascii=False))

if __name__=='__main__':
    main()
