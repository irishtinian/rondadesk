import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {launchNative} from './native-runtime.mjs';
import {nativeSettings} from './agent-settings.mjs';

const root = mkdtempSync(join(tmpdir(), 'crew-utf8-'));
const expected = 'á 🦉 instrucciones';
try {
  // Deliberately split each multibyte character across separate pipe writes.
  writeFileSync(join(root, 'native_bridge.py'), `import sys,time,json
sys.stdin.readline()
data=json.dumps({'type':'result','text':${JSON.stringify(expected)}},ensure_ascii=False).encode('utf-8')+b'\\n'
for byte in data:
 sys.stdout.buffer.write(bytes([byte]));sys.stdout.buffer.flush();time.sleep(.005)
`);
  writeFileSync(join(root, 'settings-claw.mjs'), `process.stdin.once('data', async()=>{
const data=Buffer.from(JSON.stringify({content:${JSON.stringify(expected)}}));
for(const byte of data){process.stdout.write(Buffer.from([byte]));await new Promise(r=>setTimeout(r,5));}
});`);
  const results = await Promise.all([
    launchNative({root,agent:'codex',platform:'codex',request:{},onEvent(){}}).promise,
    nativeSettings(root,'openclaw',{op:'read',file:'SOUL.md'}).then(x=>x.content),
  ]);
  assert.deepEqual(results,[expected,expected]);
  console.log('PASS: native output and settings preserve split UTF-8 characters.');
} finally { rmSync(root,{recursive:true,force:true}); }
