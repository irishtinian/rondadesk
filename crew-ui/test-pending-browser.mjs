// Manual browser fixture: no real agents, settings, or production data.
// Open http://127.0.0.1:4306; stop with Ctrl+C after the UI check.
import {mkdtempSync,copyFileSync,cpSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import http from 'node:http';
const source=dirname(fileURLToPath(import.meta.url));
const root=mkdtempSync(join(tmpdir(),'crew-browser-fixture-'));
for(const file of ['server.mjs','load-env.mjs','runtime-paths.mjs','local-tools.mjs','workflows.mjs','attachment_cli.py','attachments.mjs','jobs.mjs','job_runner.py','mycrewai_job.py','pc-files.mjs','notifications.mjs','live-state.mjs','background-state.mjs','agent-settings.mjs','projects.mjs','runtime-errors.mjs','hermes-admin.mjs','gemini-panel.mjs','claude-panel.mjs','participants.json','model-options.json'])copyFileSync(join(source,file),join(root,file));
cpSync(join(source,'public'),join(root,'public'),{recursive:true});
mkdirSync(join(root,'data'));
writeFileSync(join(root,'data','rooms.json'),JSON.stringify({requests:[],rooms:[
  {id:'other',title:'Otra sala · prueba aislada',messages:[]},
  {id:'future-promoted',title:'Promoción futura · debe verse en Hermes',agentId:null,promotedFromAgent:'hermes',historyAgentId:'hermes',messages:[]},
  {id:'legacy-promoted',title:'Promoción anterior · no debe verse en Hermes',agentId:null,promotedFromAgent:'hermes',messages:[]},
  {id:'background',title:'Hermes · solicitudes de prueba',agentId:'hermes',messages:[]},
]}));
writeFileSync(join(root,'native-runtime.mjs'),`
export function launchNative({agent,onEvent}){
 let ended=false,finish;const pending=new Map();
 const finished=new Promise(r=>finish=r);
 function add(id,kind,title,details){const item={id,kind,agent,title,details,expiresAt:Date.now()+900000};pending.set(id,item);onEvent({type:kind,...item});}
 function complete(){onEvent({type:'background',jobId:'fixture',status:'completed',goal:'Comprobar solicitudes',result:{summary:'Respuesta y aprobación recibidas desde la interfaz'}});ended=true;finish({ok:true});}
 const promise=new Promise(resolve=>setTimeout(()=>{
  onEvent({type:'foregroundFinished'});
  onEvent({type:'background',jobId:'fixture',status:'running',goal:'Comprobar solicitudes'});
  add('question','question','Pregunta en segundo plano',{question:'¿Cómo seguimos con la prueba?'});
  resolve('Turno terminado. El trabajo en segundo plano espera tu respuesta.');
 },50));
 return {promise,finished,pending,get ended(){return ended;},cancel(){ended=true;finish({ok:false});},
 answerQuestion(id,answer){if(!pending.has(id))return false;pending.delete(id);onEvent({type:'approvalResolved',id,status:'answered',answer});add('approval','approval','Aprobación en segundo plano',{command:'Operación ficticia: no ejecuta comandos'});return true;},
 decide(id,decision){if(!pending.has(id))return false;pending.delete(id);onEvent({type:'approvalResolved',id,status:decision==='allow'?'approved':'denied'});complete();return true;}
 };
}`);
const child=spawn(process.execPath,[join(root,'server.mjs')],{env:{...process.env,PORT:'4305',LAB_ORIGIN:'http://127.0.0.1:4306',LAB_OWNER:'fixture-owner'},stdio:'inherit'});
const proxy=http.createServer((req,res)=>{
  const upstream=http.request({hostname:'127.0.0.1',port:4305,path:req.url,method:req.method,headers:{...req.headers,'tailscale-user-login':'fixture-owner'}},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res);});
  upstream.on('error',()=>{res.writeHead(502);res.end();});req.pipe(upstream);res.on('close',()=>upstream.destroy());
});
proxy.listen(4306,'127.0.0.1',()=>console.log('Isolated browser fixture: http://127.0.0.1:4306'));
process.on('SIGINT',()=>{proxy.close();child.once('exit',()=>{rmSync(root,{recursive:true,force:true});process.exit();});child.kill();});
