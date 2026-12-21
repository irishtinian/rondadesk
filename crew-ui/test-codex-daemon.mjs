import {spawnSync} from 'node:child_process';
const result=spawnSync('python3',['test-codex-daemon.py'],{stdio:'inherit',timeout:15000});
if(result.error||result.status!==0)throw result.error||Error('Codex daemon protocol test failed');
