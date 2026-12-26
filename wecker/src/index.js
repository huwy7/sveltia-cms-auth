import { DurableObject } from 'cloudflare:workers';
import { runde } from './logik.js';

export class Wecker extends DurableObject {
  async runde() { await runde(this.env, this.ctx.storage); }
}

export default {
  async scheduled(_ereignis, env) { await env.SPEICHER.get(env.SPEICHER.idFromName('runlab')).runde(); },
};
