import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readdirSync,statSync,lstatSync,symlinkSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

// Datos ficticios en un directorio temporal: nunca se ejecuta contra data/ ni contra el destino de producción.
const root=dirname(fileURLToPath(import.meta.url)),dir=mkdtempSync(join(tmpdir(),'crew-backup-'));
process.on('exit',()=>rmSync(dir,{recursive:true,force:true}));
const data=join(dir,'data'),dest=join(dir,'backups'),pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const put=(path,content)=>{mkdirSync(dirname(join(data,path)),{recursive:true});writeFileSync(join(data,path),content);};
put('rooms.json',JSON.stringify({rooms:[{id:'r1',title:'Ficticia ñ',messages:[]}],requests:[]}));
put('workflows.json','{"workflows":[]}');put('notifications.json','{"enabled":true}');
put('attachments/r1/original.bin',Buffer.alloc(300000,7));put('attachments/r1/index.json','{"files":[]}');
put('boards/demo/board.json','{"tasks":[]}');put('settings-versions/claude/1.json','{"v":1}');
put('rooms.json.tmp','partial');put('attachments/r1/draft.upload','partial');put('attachments/outbox/run/result.txt','temporary');put('attachments/.index.tmp','partial');
symlinkSync('/etc/hostname',join(data,'attachments','r1','link'));
const run=()=>spawnSync('/usr/bin/python3',[join(root,'backup-rooms.py'),'--data',data,'--destination',dest],{encoding:'utf8'});
const names=()=>readdirSync(dest).sort(),snaps=()=>names().filter(name=>/^crew-data-\d{8}-\d{6}$/.test(name)),rooms=()=>names().filter(name=>/^crew-rooms-.*\.json$/.test(name));
const mode=path=>lstatSync(path).mode&0o777;
function tree(base,prefix=''){return readdirSync(join(base,prefix),{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?tree(base,join(prefix,entry.name)):[join(prefix,entry.name)]).sort();}

let result=run();assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/Room backup validated/);assert.match(result.stdout,/Data snapshot validated: crew-data-\d{8}-\d{6} \(0 linked, 7 copied\)/);
assert.equal(rooms().length,1,'rooms.json keeps its existing validated JSON copy');assert.deepEqual(JSON.parse(readFileSync(join(dest,rooms()[0]),'utf8')),JSON.parse(readFileSync(join(data,'rooms.json'),'utf8')));assert.equal(mode(join(dest,rooms()[0])),0o600);
assert.equal(snaps().length,1);const first=join(dest,snaps()[0]);
assert.deepEqual(tree(first),['attachments/r1/index.json','attachments/r1/original.bin','boards/demo/board.json','notifications.json','rooms.json','settings-versions/claude/1.json','workflows.json'].sort(),'whole data/ without temporaries, outbox or symlinks');
for(const file of tree(first)){assert.equal(mode(join(first,file)),0o600);assert.deepEqual(readFileSync(join(first,file)),readFileSync(join(data,file)));}
assert.equal(mode(first),0o700);assert.equal(mode(join(first,'attachments','r1')),0o700);assert.equal(mode(dest),0o700);

// Segunda copia: lo que no cambió se enlaza (no ocupa de nuevo); lo que cambió se copia y la copia anterior queda intacta.
await pause(1100);put('rooms.json',JSON.stringify({rooms:[{id:'r1',title:'Cambiada',messages:[{id:'m'}]}],requests:[]}));put('attachments/r1/new.txt','nuevo');
result=run();assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/\(6 linked, 2 copied\)/);
assert.equal(snaps().length,2);const second=join(dest,snaps()[1]);
assert.equal(statSync(join(second,'attachments/r1/original.bin')).ino,statSync(join(first,'attachments/r1/original.bin')).ino,'unchanged attachment is a hardlink, not a second copy');
assert.notEqual(statSync(join(second,'attachments/r1/original.bin')).ino,statSync(join(data,'attachments/r1/original.bin')).ino,'backups never share an inode with live data');
assert.notEqual(statSync(join(second,'rooms.json')).ino,statSync(join(first,'rooms.json')).ino);
assert.equal(JSON.parse(readFileSync(join(first,'rooms.json'),'utf8')).rooms[0].title,'Ficticia ñ');assert.equal(JSON.parse(readFileSync(join(second,'rooms.json'),'utf8')).rooms[0].title,'Cambiada');
assert.equal(readFileSync(join(second,'attachments/r1/new.txt'),'utf8'),'nuevo');assert(!existsSync(join(first,'attachments/r1/new.txt')));

// Rotación: 14 copias de cada tipo; se van las más antiguas; una `.partial` interrumpida se limpia y no cuenta.
for(let i=0;i<15;i++){const stamp='20200101-0000'+String(i).padStart(2,'0');mkdirSync(join(dest,'crew-data-'+stamp));writeFileSync(join(dest,'crew-data-'+stamp,'rooms.json'),'{"rooms":[]}');writeFileSync(join(dest,'crew-rooms-'+stamp+'.json'),'{"rooms":[]}');}
mkdirSync(join(dest,'crew-data-20210101-000000.partial'));writeFileSync(join(dest,'unrelated.txt'),'keep');
await pause(1100);result=run();assert.equal(result.status,0,result.stderr);
assert.equal(snaps().length,14);assert.equal(rooms().length,14);assert(snaps().includes(first.split('/').pop())&&snaps().includes(second.split('/').pop()),'recent snapshots survive');
assert.deepEqual(snaps().slice(0,11),Array.from({length:11},(_,i)=>'crew-data-20200101-0000'+String(i+4).padStart(2,'0')));assert(!names().some(name=>name.endsWith('.partial')));assert(existsSync(join(dest,'unrelated.txt')));
assert.equal(readFileSync(join(second,'attachments/r1/original.bin')).length,300000,'removing old snapshots never empties linked files');

// rooms.json inválido: falla sin crear copias nuevas.
const count=names().length;await pause(1100);put('rooms.json','{"rooms":');result=run();assert.notEqual(result.status,0);assert.equal(names().length,count);
console.log('PASS: validated rooms copy unchanged, full data snapshot with 0600/0700, temporaries/outbox/symlinks excluded, hardlinked unchanged files, 14-copy rotation, stale partial cleanup, invalid rooms rejected.');
