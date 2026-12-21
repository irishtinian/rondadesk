#!/usr/bin/env node
// Hygiene scanner for the RondaDesk starter repo: fails on secrets, personal emails, real tailnet URLs, or hardcoded host home paths.
import {readdirSync,readFileSync,statSync} from 'node:fs';
import {join,relative,extname} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT=join(fileURLToPath(import.meta.url),'..','..');
const SKIP_DIRS=new Set(['.git','node_modules','data','runtime','workspaces','vendor']);
const TEXT_EXTS=new Set(['.js','.mjs','.cjs','.ts','.py','.json','.md','.html','.css','.yml','.yaml','.sh','.txt','.webmanifest','.example','']);

const PATTERNS=[
 {name:'Private key block',re:/-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/},
 {name:'OpenAI/Anthropic/GitHub token',re:/\b(?:sk-[A-Za-z0-9]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/},
 {name:'Real Gmail address',re:/\b[a-z0-9._%+-]+@gmail\.com\b/i},
 {name:'Hardcoded Linux /home/<user> path',re:/\/home\/(?!node\b)[a-z0-9_-]+\//i},
 {name:'Hardcoded /mnt/ personal mount',re:/\/mnt\/[a-z0-9_-]+\//i},
 {name:'Non-example Tailscale hostname',re:/https?:\/\/(?!.*example\.ts\.net)[a-z0-9.-]+\.ts\.net\b/i},
];

// Optional extra local terms supplied via env (never committed to repo): PRIVACY_EXTRA_TERMS="term1,term2"
if(process.env.PRIVACY_EXTRA_TERMS){
 for(const raw of process.env.PRIVACY_EXTRA_TERMS.split(',').map(s=>s.trim()).filter(Boolean)){
  PATTERNS.push({name:`Extra term (${raw})`,re:new RegExp(raw.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i')});
 }
}

const hits=[];
function walk(dir){
 for(const entry of readdirSync(dir)){
  if(SKIP_DIRS.has(entry))continue;
  const full=join(dir,entry),st=statSync(full);
  if(st.isDirectory()){walk(full);continue;}
  const ext=extname(entry);
  if(!TEXT_EXTS.has(ext)&&entry!=='Dockerfile')continue;
  const rel=relative(ROOT,full);
  if(rel==='scripts/privacy-check.mjs')continue;
  const content=readFileSync(full,'utf8');
  const lines=content.split('\n');
  for(let i=0;i<lines.length;i++){
   for(const {name,re} of PATTERNS){
    if(re.test(lines[i]))hits.push(`${rel}:${i+1} [${name}] -> ${lines[i].trim().slice(0,120)}`);
   }
  }
 }
}
walk(ROOT);
if(hits.length){
 console.error('FAIL: privacy-check found '+hits.length+' issue(s):\n'+hits.join('\n'));
 process.exit(1);
}
console.log('PASS: privacy-check (0 secrets, 0 personal emails, 0 hardcoded host paths, 0 real tailnet URLs).');
