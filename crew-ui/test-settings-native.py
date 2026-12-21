import sys,json,subprocess,tempfile,hashlib,os,importlib.util
from pathlib import Path
root=Path(__file__).parent
spec=importlib.util.spec_from_file_location('adapter',root/'settings-hermes.py');adapter=importlib.util.module_from_spec(spec);spec.loader.exec_module(adapter)
sys.path.insert(0,str(Path.home()/'.hermes/hermes-agent'))
from pm.environments import activate_dependencies
activate_dependencies(Path.home()/'.hermes/hermes-agent')
from utils import atomic_write_text
with tempfile.TemporaryDirectory(prefix='crew-settings-') as d:
 p=Path(d)/'SOUL.md';p.write_text('original');before=adapter.read_document(p)
 p.write_text('external change')
 try:adapter.save_document(p,before['hash'],'stale overwrite',atomic_write_text);raise AssertionError('stale save allowed')
 except ValueError as e:assert str(e)=='conflict'
 assert p.read_text()=='external change'
 current=adapter.read_document(p);adapter.save_document(p,current['hash'],'new',atomic_write_text);assert p.read_text()=='new'
 link=Path(d)/'link';link.symlink_to(p)
 try:adapter.read_document(link);raise AssertionError('symlink allowed')
 except ValueError:pass
 print('PASS Hermes real atomic writer: stale guard, save, symlink rejection.')
for agent,cmd in [('hermes',[sys.executable,str(root/'settings-hermes.py')]),('openclaw',['node',str(root/'settings-claw.mjs')])]:
 def call(req):
  p=subprocess.run(cmd,input=json.dumps(req)+'\n',text=True,capture_output=True,timeout=35);assert p.returncode==0;return json.loads(p.stdout)
 original=call({'op':'read','file':'SOUL.md'});assert original.get('exists') and original.get('hash'),original
 refused=call({'op':'write','file':'SOUL.md','hash':'0'*64,'content':'TEST MUST NEVER BE WRITTEN'});assert refused.get('error')=='conflict',refused
 assert call({'op':'read','file':'SOUL.md'})['hash']==original['hash']
 # Exercise the real positive write contract with identical bytes, no personality change.
 saved=call({'op':'write','file':'SOUL.md','hash':original['hash'],'content':original['content']});assert saved.get('ok'),saved
 assert call({'op':'read','file':'SOUL.md'})['hash']==original['hash']
 print(agent+': PASS native stale rejection and identical-content save; original content unchanged.')
