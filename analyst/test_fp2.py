import unittest
from fp2 import profile,events,bucket,DAY

def sample(n=1):
    rows=[]
    def add(t,v,cap='alarm_motion'):
        rows.append(dict(t=t,seq=len(rows),cap=cap,value=v,source='live'))
    add(0,False)
    for i in range(n):
        add(i*DAY+1000,True)
        add(i*DAY+301000,False)
    return rows,add

class Tests(unittest.TestCase):
    def test_learn(self):
        rows,_=sample(15)
        p=profile(rows,16*DAY,{})
        self.assertEqual(p['profile'],dict(n=15,median_min=5,p95_min=5))
        self.assertTrue(p['ready'])
        self.assertEqual(len(p['slots']),2)
    def test_prior_only(self):
        rows,add=sample(12)
        add(12*DAY+1,True)
        add(12*DAY+2,True,'alarm_disagreement')
        p=profile(rows,13*DAY,{})
        self.assertEqual(p['episodes'][-1]['verdict'],'a_verifier')
        self.assertEqual(p['profile']['n'],12)
    def test_ghost(self):
        rows,add=sample()
        add(2000,True,'alarm_ghost_presence')
        self.assertEqual(profile(rows,DAY,{})['profile']['n'],0)
        self.assertEqual(profile(rows,DAY,{'1000':'presence'})['profile']['n'],1)
        self.assertEqual(profile(rows,DAY,{'1000':'faux_positif'})['counts']['faux_positif'],1)
    def test_gap(self):
        for k,v in [('@available',False),('alarm_stale',True),('alarm_motion',None)]:
            rows,add=sample()
            add(3000,v,k)
            self.assertFalse(profile(rows,DAY,{})['episodes'])
    def test_censored(self):
        rows,_=sample()
        self.assertFalse(profile(rows[1:],DAY,{})['episodes'])
        rows[1]['source']='snapshot'
        self.assertFalse(profile(rows,DAY,{})['episodes'])
    def test_pagination(self):
        class Fake:
            def get(self,path,**q):
                return dict(columns=['device','t','seq','cap','value'],rows=[['d',1,1,'alarm_motion',True]],**{'from':0,'to':5,'next':'repeat'})
        with self.assertRaises(ValueError):list(events(Fake(),'d',0,5))

class Integration(unittest.TestCase):
    def test_empty_then_two_zones_and_incremental(self):
        import fp2,tempfile,json,types,sys
        from unittest.mock import patch
        class Client:
            ids=[]
            def inventory(self,path):
                if path=='/devices':return [dict(id=i,name=i,caps=[]) for i in self.ids]
                return [dict(device=i,cap='alarm_ghost_presence') for i in self.ids]
            def get(self,path,**q):
                cols=['device','t','seq','cap','value','source']
                rows=[dict(r,device=q['device']) for r in sample()[0] if q['from']<=r['t']<q['to']]
                return dict(columns=cols,rows=[[r[k] for k in cols] for r in rows],**{'from':q['from'],'to':q['to'],'next':None})
        c=Client()
        watch=types.SimpleNamespace(connect=lambda key:c,KEY=types.SimpleNamespace(read_text=lambda:'test'))
        with tempfile.TemporaryDirectory() as d,patch.dict(sys.modules,watch=watch),patch.object(fp2,'ROOT',fp2.Path(d)),patch.object(fp2.time,'time',return_value=DAY/1000):
            report=fp2.ROOT/'rapport.json'
            fp2.run()
            self.assertEqual(json.loads(report.read_text())['status'],'aucune_zone_collectee')
            c.ids=['A','B']
            fp2.run()
            fp2.run()
            zones=json.loads(report.read_text())['zones']
            self.assertEqual([x['profile']['n'] for x in zones.values()],[1,1])
