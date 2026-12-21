import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

// DOM mínimo y estado ficticio: comprueba el aviso «Hay una versión nueva» de public/concurrency.js sin navegador.
class Element {
  constructor(tag='div'){this.tag=tag;this.children=[];this.hidden=false;this.textContent='';this.attributes={};this.dataset={};this.siblingsBefore=[];}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  setAttribute(name,value){this.attributes[name]=value;}
  before(...nodes){this.siblingsBefore.push(...nodes);for(const node of nodes)if(node.id)byId.set('#'+node.id,node);}
  after(...nodes){for(const node of nodes)if(node.id)byId.set('#'+node.id,node);}
}
const byId=new Map(),nav=new Element('nav');let reloads=0;
const document={createElement:tag=>new Element(tag),querySelector:selector=>selector==='.spaces-nav'?nav:byId.get(selector)||null};
const state={rooms:[],agents:{},rounds:[],backgroundWorkers:[],concurrency:{limit:3,activeRoomIds:[]}};
const context=vm.createContext({document,state,location:{reload(){reloads++;}},navigateSpace(){}});
const source=readFileSync(new URL('public/concurrency.js',import.meta.url),'utf8');
assert(!/innerHTML|\.style\b|style=/.test(source),'strict CSP: no innerHTML or inline styles');
vm.runInContext(source,context);
const banner=()=>byId.get('#build-notice');

context.renderConcurrency();assert.equal(banner(),undefined,'servers without a build field never show the notice');
state.build='aaaaaaaaaaaa';context.renderConcurrency();context.renderConcurrency();assert.equal(banner(),undefined,'the first build seen is the loaded one');
state.build='bbbbbbbbbbbb';context.renderConcurrency();
const notice=banner();assert(notice,'a different build shows the notice');assert.equal(notice.hidden,false);assert.equal(notice.attributes.role,'status');assert.equal(notice.className,'build-notice');
assert.deepEqual(nav.siblingsBefore,[notice],'placed in normal flow above the navigation, away from the composer');
const [text,button]=notice.children;assert.equal(text.textContent,'Hay una versión nueva');assert.equal(button.tag,'button');assert.equal(button.textContent,'Recargar');assert.equal(button.type,'button');
assert.equal(reloads,0,'never reloads on its own');context.renderConcurrency();assert.equal(nav.siblingsBefore.length,1,'rendered once');
button.onclick();assert.equal(reloads,1);
state.build='aaaaaaaaaaaa';context.renderConcurrency();assert.equal(notice.hidden,true,'a rollback to the loaded build hides it');
state.build='cccccccccccc';context.renderConcurrency();assert.equal(notice.hidden,false);assert.equal(nav.siblingsBefore.length,1);
const css=readFileSync(new URL('public/workflows.css',import.meta.url),'utf8');assert(/\.build-notice button\{[^}]*min-height:44px/.test(css),'reload target is at least 44px');assert(!/\.build-notice\{[^}]*position:(fixed|sticky)/.test(css));
console.log('PASS: new-version notice appears only on a changed build, role=status, 44px reload button, no automatic reload.');
