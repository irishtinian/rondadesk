import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// Explicit allowlist: no real accounts, model calls, or production servers.
// Sequential execution also prevents fixtures competing for listener ports.
const tests = ['codex-daemon','utf8','settings','management','claw-console','claw-action-api','claw-approvals','session-api','pending-ui','navigation-status','shortcuts-share','history-scope','permission-copy','local-access',
  'live-api','native-api','antigravity-bridge','gemini-panel','claude-panel','studio','background-api','subagents-api','invitations','relays','promotion','concurrency','hermes-admin','hermes-ui','claw-ui','chat-api','chat-ui','markdown-ui','history-search','activity-ui','activity-store','build-notice','backup','kanvas-api','notifications','attachments','media-attachments','archives','jobs','jobs-api','parallel','context','workflows','workflows-ui','enhancements-api','models-api','models-ui','system-restart'];
for (const name of tests) {
  console.log(`\nTesting ${name}`);
  const result = spawnSync(process.execPath,[`test-${name}.mjs`],{
    cwd:fileURLToPath(new URL('.',import.meta.url)),stdio:'inherit',timeout:120000,env:{...process.env,RONDADESK_RUNTIME:'native'},
  });
  if(result.error||result.status!==0){console.error(result.error||`Failed: ${name}`);process.exit(1);}
}
console.log('\nPASS: all isolated tests.');
