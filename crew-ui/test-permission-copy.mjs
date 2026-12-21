// Los textos sobre permisos dicen lo que hace el puente: aprobaciones por defecto y acceso total solo si se activa.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {describeAgents} from './native-runtime.mjs';
const read=file=>readFileSync(new URL(file,import.meta.url),'utf8');
const describe=env=>describeAgents(JSON.parse(read('participants.json')).agents,{RONDADESK_RUNTIME:'native',...env});
assert.match(describe({}).codex.permissionNotice,/pide aprobación/);
assert.match(describe({RONDADESK_CODEX_ACCESS:'full'}).codex.permissionNotice,/acceso total, sin aprobaciones/);
assert.match(describe({}).gemini.permissionNotice,/pide aprobación para acciones irreversibles/);
assert.match(describe({RONDADESK_GEMINI_MODE:'auto'}).gemini.permissionNotice,/sin confirmación/);
assert.match(describe({RONDADESK_RUNTIME:'http',EXAMPLE_AGENT_API_URL:'http://127.0.0.1:1'}).claude.permissionNotice,/no ejecuta herramientas/);
const missing=describeAgents({x:{platform:'desconocida',available:true}},{});assert.equal(missing.x.available,false);
assert.match(read('public/invitations.js'),/permissionNotice/);
assert.doesNotMatch(read('public/spaces.js'),/Acceso total sin aprobaciones/);
console.log('PASS: truthful permission descriptions for default, full-access, HTTP and missing runtimes.');
