// Isolated unit test for adapters/example-adapter.mjs using a local loopback mock HTTP server.
import http from 'node:http';
import assert from 'node:assert/strict';
import {launchExampleAdapter} from './adapters/example-adapter.mjs';

let slowRes=null;
const server=http.createServer((req,res)=>{
 let body='';req.on('data',c=>body+=c);req.on('end',()=>{
  const parsed=JSON.parse(body||'{}');
  if(parsed.messages?.some(m=>m.content.includes('SLOW_TEST'))){
   slowRes=res;return; // keep open until cancelled
  }
  res.writeHead(200,{'Content-Type':'application/json'});
  res.end(JSON.stringify({choices:[{message:{content:'Respuesta verificada del adaptador real de ejemplo.'}}]}));
 });
});

await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const {port}=server.address();
const apiUrl=`http://127.0.0.1:${port}/v1/chat/completions`;

try{
 // 1. Happy path
 const events=[];
 const handle=launchExampleAdapter({
  agent:'codex',
  request:{sessionId:'sess-1',prompt:'Hola adaptador'},
  onEvent:ev=>events.push(ev),
  env:{EXAMPLE_AGENT_API_URL:apiUrl,EXAMPLE_AGENT_MODEL:'mock-model'},
 });
 const text=await handle.promise;
 const done=await handle.finished;
 assert.equal(text,'Respuesta verificada del adaptador real de ejemplo.');
 assert.deepEqual(done,{ok:true});
 assert.equal(handle.ended,true);
 assert.deepEqual(events.map(e=>e.type),['session','model','status','text','accepted']);

 // 2. Missing URL fails gracefully
 const missing=launchExampleAdapter({agent:'codex',request:{sessionId:'s2',prompt:'hi'},onEvent:()=>{},env:{}});
 await assert.rejects(missing.promise,/EXAMPLE_AGENT_API_URL/);
 assert.equal((await missing.finished).ok,false);

 // 3. Cancel aborts in-flight HTTP call
 const slow=launchExampleAdapter({agent:'codex',request:{sessionId:'s3',prompt:'SLOW_TEST'},onEvent:()=>{},env:{EXAMPLE_AGENT_API_URL:apiUrl}});
 setTimeout(()=>slow.cancel(),80);
 await assert.rejects(slow.promise);
 assert.equal((await slow.finished).ok,false);
 slowRes?.destroy();

 console.log('PASS: example-adapter contract (events, response, missing-config guard, cancel).');
}finally{
 server.closeAllConnections?.();
 server.close();
}
