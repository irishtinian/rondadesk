import {createSettings} from './agent-settings.mjs';
import {mkdtempSync,rmSync,readFileSync,readdirSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {createHash} from 'node:crypto';import assert from 'node:assert/strict';
const root=mkdtempSync(join(tmpdir(),'crew-settings-'));let text='Original personality\n',busy=false,writes=0,held=null;
const hash=()=>createHash('sha256').update(text).digest('hex');
const native=async(agent,r)=>{if(r.op==='read')return {content:text,hash:hash(),exists:true};if(r.op==='catalog')return {files:[]};if(r.op==='write'){if(held)await held;if(r.hash!==hash()){const e=Error('native conflict');e.status=409;throw e;}text=r.content;writes++;return {ok:true};}};
const settings=createSettings({root,busy:()=>busy,native});const base={agent:'hermes',file:'SOUL.md'};
try{
 await assert.rejects(settings.handle('read',{agent:'analyst',file:'SOUL.md'}));
 await assert.rejects(settings.handle('read',{...base,file:'../../.env'}));
 await assert.rejects(settings.handle('review',{...base,file:'MEMORY.md',content:'no',hash:hash()}));
 const old=hash();let r=await settings.handle('review',{...base,hash:old,content:'New personality\n'});assert.equal(writes,0);
 busy=true;await assert.rejects(settings.handle('commit',{...base,reviewId:r.id}),e=>e.status===409);busy=false;
 text='External edit\n';await assert.rejects(settings.handle('commit',{...base,reviewId:r.id}),e=>e.status===409);assert.equal(text,'External edit\n');
 await assert.rejects(settings.handle('review',{...base,hash:old,content:'stale'}),e=>e.status===409);
 r=await settings.handle('review',{...base,hash:hash(),content:'Reviewed edit\n'});await settings.handle('commit',{...base,reviewId:r.id});assert.equal(text,'Reviewed edit\n');assert.equal(writes,1);
 await assert.rejects(settings.handle('commit',{...base,reviewId:r.id}),e=>e.status===409);
 const read=await settings.handle('read',base);assert.equal(read.versions.length,1);assert(!('content' in read.versions[0]));
 await assert.rejects(settings.handle('review',{agent:'openclaw',file:'SOUL.md',hash:hash(),versionId:read.versions[0].id}));
 r=await settings.handle('review',{...base,hash:hash(),versionId:read.versions[0].id});assert.equal(r.after,'External edit\n');assert.equal(text,'Reviewed edit\n');
 await settings.handle('commit',{...base,reviewId:r.id});assert.equal(text,'External edit\n');assert.equal((await settings.handle('read',base)).versions.length,2);
 let release;held=new Promise(r=>release=r);r=await settings.handle('review',{...base,hash:hash(),content:'Concurrent test\n'});const saving=settings.handle('commit',{...base,reviewId:r.id});await new Promise(r=>setImmediate(r));assert(settings.isSaving('hermes'));await assert.rejects(settings.handle('commit',{...base,reviewId:r.id}),e=>e.status===409);release();await saving;held=null;assert(!settings.isSaving('hermes'));
 console.log('PASS settings: fixed scope, review required, stale edits rejected, busy guard, single-use review, restore binding, backup before write, serialized saves.');
}finally{rmSync(root,{recursive:true,force:true});}
