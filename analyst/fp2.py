"""Historian Analyst plug-in. All timestamps in ms, read-only Historian."""
import json, math, os, time, sys
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo
from statistics import median
from collections import Counter

TZ = ZoneInfo("Europe/Paris")
DAY = 86400000
ROOT = Path('/state')
CAPS = {'alarm_motion','@available','alarm_stale','alarm_ghost_presence',
        'alarm_reference_active','alarm_confirmed','alarm_disagreement','measure_presence_duration'}

def bucket(t):
    dt = datetime.fromtimestamp(t/1000,TZ)
    return ('weekend' if dt.weekday()>=5 else 'semaine') + '-' + str(dt.hour//4*4).zfill(2)+'h'

def stats(values):
    v = sorted(values)
    return dict(n=len(v),median_min=round(median(v),2),p95_min=round(v[math.ceil(.95*len(v))-1],2))

def profile(rows, end, labels):
    # Train strictly on prior complete sessions; a positive snapshot is left censored.
    sessions, history, bins = [], [], {}
    state, current, previous, excluded = {}, None, None, Counter()
    def finish(stop, closed):
        if not current or stop <= current['start']: return
        start = current['start']
        length = (stop-start)/60000
        slot = bucket(start)
        local = bins.get(slot,[])
        base = local if len(local)>=12 else history
        reasons = []
        if current['ghost']: reasons.append('suspicion_FP2')
        if len(base)>=12:
            baseline = stats(base)
            if length > max(10, baseline['p95_min']*1.5): reasons.append('duree_atypique')
            if closed and len(history)>=30 and len(local)==0: reasons.append('horaire_rare')
        label = labels.get(str(start))
        if label not in ('presence','faux_positif'): label=None
        if label: verdict=label
        elif current['confirmed']: verdict='corrobore'
        elif current['ghost'] or (current['conflict'] and reasons): verdict='a_verifier'
        elif reasons: verdict='atypique'
        else: verdict='non_verifie'
        sessions.append(dict(start_ms=start,local=datetime.fromtimestamp(start/1000,TZ).isoformat(),
                             minutes=round(length,2),closed=closed,verdict=verdict,reasons=reasons,
                             temoin_observe=current['reference'],contradiction=current['conflict'],reference_positive=current['confirmed']))
        if closed and (label=='presence' or (not label and (current['confirmed'] or
                (not current['conflict'] and not reasons)))):
            history.append(length)
            bins.setdefault(slot,[]).append(length)
    for r in sorted(rows,key=lambda x:(x['t'],x['seq'])):
        t,k,v = r['t'],r['cap'],r['value']
        if k not in CAPS or t>=end: continue
        if k=='measure_presence_duration':
            if current and type(v) in (float,int) and v+2 < (t-current['start'])/60000 and v>0:
                current=None
                previous=None
                excluded['rupture_duree']+=1
            continue
        if type(v) is not bool: v=None
        state[k]=v
        if state.get('@available',True) is not True or state.get('alarm_stale',False) is not False or (k=='alarm_motion' and v is None):
            if current: excluded['indisponible']+=1
            current=previous=None
            continue
        if k=='alarm_motion':
            if v and previous is False and r.get('source')!='snapshot':
                current=dict(start=t,ghost=False,confirmed=False,conflict=False,reference=state.get('alarm_reference_active') is True)
            elif v and previous is None: excluded['debut_inconnu']+=1
            elif not v and current:
                if r.get('source')=='snapshot': excluded['fin_inconnue']+=1
                else: finish(t,True)
                current=None
            previous=v
        if current and v is True:
            for cap,field in [('alarm_reference_active','reference'),('alarm_ghost_presence','ghost'),('alarm_confirmed','confirmed'),('alarm_disagreement','conflict')]:
                if k==cap: current[field]=True
    if current: finish(end,False)
    return dict(profile=stats(history) if history else {'n':0},ready=len(history)>=12,
                slots={k:stats(v) for k,v in bins.items()},excluded=excluded,
                counts=Counter(s['verdict'] for s in sessions),episodes=sessions,
                missing=sorted(CAPS-{r['cap'] for r in rows}))

def events(client,device,start,end):
    query={'from':start,'to':end,'device':device,'order':'asc','limit':1000,'source':'live,insights,snapshot'}
    seen=set()
    while True:
        page=client.get('/events',**query)
        if page['from']!=start or page['to']!=end: raise ValueError('window')
        for raw in page['rows']:
            r=dict(zip(page['columns'],raw,strict=True))
            if r['device']!=device or not start<=r['t']<end: raise ValueError('scope')
            if r['cap'] in CAPS: yield r
        cursor=page['next']
        if cursor is None:return
        if cursor in seen or len(seen)>=500: raise ValueError('cursor')
        seen.add(cursor)
        query['cursor']=cursor

def save(path,data):
    temp=path.with_suffix('.tmp')
    temp.write_text(json.dumps(data,ensure_ascii=False,indent=2))
    temp.replace(path)

def run():
    from watch import connect, KEY
    client=connect(KEY.read_text().strip())
    end=int(time.time()*1000)-15000
    start=end-28*DAY
    devices={d['id']:d for d in client.inventory('/devices')}
    caps={i:{p[0] for p in d.get('caps',[])} for i,d in devices.items()}
    for c in client.inventory('/capabilities'):
        caps.setdefault(c['device'],set()).add(c['cap'])
    labels=ROOT/'labels.json'
    labels=json.loads(labels.read_text()) if labels.exists() else {}
    report=dict(start_ms=start,end_ms=end,zones={})
    for i,keys in caps.items():
        if not keys.intersection({'alarm_reference_active','alarm_ghost_presence','measure_presence_duration','alarm_disagreement'}):continue
        if not {'measure_presence_duration','measure_absence_duration'}<=keys and 'alarm_ghost_presence' not in keys:continue
        cache=ROOT/('cache-'+__import__('hashlib').sha256(i.encode()).hexdigest()+'.json')
        old=json.loads(cache.read_text()) if cache.exists() else {}
        since=max(start,min(end-3600000,old.get('end',start)-3600000))
        rows=[r for r in old.get('rows',[]) if start<=r['t']<since]
        while since<end:
            stop=min(end,since+DAY)
            rows.extend(events(client,i,since,stop))
            since=stop
        save(cache,dict(end=end,rows=rows))
        data=profile(rows,end,labels.get(i,{}))
        report['zones'][i]=dict(name=devices.get(i,{}).get('name',i),
            scope='principal' if 'measure_last_sync_age' in keys else 'zone_possible',**data)
    report['status']='ok' if report['zones'] else 'aucune_zone_collectee'
    save(ROOT/'rapport.json',report)
    print(report['status'],len(report['zones']),'appareils',flush=True)

if __name__=='__main__':
    os.umask(0o077)
    while True:
        try:
            run()
            save(ROOT/'health.json',dict(ok=True,t=int(time.time())))
        except Exception as exc:
            save(ROOT/'health.json',dict(ok=False,error=type(exc).__name__,t=int(time.time())))
            print('Lecture impossible',type(exc).__name__,flush=True)
            if '--once' in sys.argv: sys.exit(1)
        if '--once' in sys.argv: break
        time.sleep(3600)
