// Default runtime dispatcher for live mode (`npm run start:live`).
// In Demo Replay mode (`npm start`), `demo/start-demo.mjs` replaces this module with `demo/replay-runtime.mjs`.
// To plug in OpenClaw, Hermes, Claude Code, Codex, Gemini, or your own CLI/API runtime, see `adapters/ADAPTERS.md`.
import {launchExampleAdapter} from './adapters/example-adapter.mjs';

export function launchNative(options){
 return launchExampleAdapter({...options,env:{...process.env,...(options?.env||{})}});
}
