import { createRequire } from 'node:module';
import type { Database } from './database.js';
const webpush=createRequire(import.meta.url)('web-push') as typeof import('web-push');

type Subscription=import('web-push').PushSubscription;
function validEndpoint(value:string) {
  try {
    const u=new URL(value);
    return u.protocol==='https:'&&!u.username&&!u.password&&
      (u.hostname==='fcm.googleapis.com'||u.hostname==='updates.push.services.mozilla.com'||
       u.hostname==='web.push.apple.com'||u.hostname.endsWith('.notify.windows.com'));
  } catch { return false; }
}
export class WicketPush {
  readonly publicKey=process.env.VAPID_PUBLIC_KEY||'';
  private readonly privateKey=process.env.VAPID_PRIVATE_KEY||'';
  private readonly subject=process.env.VAPID_SUBJECT||'';
  constructor(private db:Database) {}
  get enabled() { return Boolean(this.publicKey&&this.privateKey&&this.subject); }
  async init() {
    await this.db.exec('CREATE TABLE IF NOT EXISTS push_subscriptions (endpoint TEXT NOT NULL, match_id TEXT NOT NULL, user_id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(endpoint,match_id))');
  }
  async subscribe(user:string,match:string,sub:Subscription) {
    if(!this.enabled)throw Object.assign(Error('Push notifications are not configured'),{statusCode:503});
    if(!sub||typeof sub.endpoint!=='string'||!validEndpoint(sub.endpoint)||
      typeof sub.keys?.p256dh!=='string'||typeof sub.keys?.auth!=='string'||
      sub.endpoint.length>2048||sub.keys.p256dh.length>256||sub.keys.auth.length>256)
      throw Object.assign(Error('Invalid push subscription'),{statusCode:400});
    await this.db.prepare('INSERT INTO push_subscriptions (endpoint,match_id,user_id,body) VALUES (?,?,?,?) ON CONFLICT(endpoint,match_id) DO UPDATE SET user_id=excluded.user_id,body=excluded.body')
      .run(sub.endpoint,match,user,JSON.stringify(sub));
  }
  async unsubscribe(user:string,match:string,endpoint:string) {
    await this.db.prepare('DELETE FROM push_subscriptions WHERE endpoint=? AND match_id=? AND user_id=?').run(endpoint,match,user);
  }
  async notify(match:string) {
    if(!this.enabled)return;
    const rows=await this.db.prepare('SELECT endpoint,body FROM push_subscriptions WHERE match_id=?').all(match);
    const payload=JSON.stringify({title:'Krikbuzz Live · Wicket',body:'A wicket just fell. Open the scorebook.',matchId:match});
    for(let i=0;i<rows.length;i+=20)await Promise.all(rows.slice(i,i+20).map(async row=>{
      try {
        await webpush.sendNotification(JSON.parse(String(row.body)),payload,{
          vapidDetails:{subject:this.subject,publicKey:this.publicKey,privateKey:this.privateKey},TTL:60,timeout:10000
        });
      } catch(error) {
        const status=(error as {statusCode?:number}).statusCode;
        if(status===404||status===410)await this.db.prepare('DELETE FROM push_subscriptions WHERE endpoint=?').run(String(row.endpoint));
      }
    }));
  }
}
