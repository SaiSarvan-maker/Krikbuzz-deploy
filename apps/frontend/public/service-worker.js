const SHELL='krikbuzz-shell-v1';
const DATA='krikbuzz-scorecards-v1';
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(SHELL);
  const response=await fetch('/');
  const html=await response.clone().text();
  await cache.put('/',response);
  const assets=[...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m=>m[1]);
  await cache.addAll([...assets,'/icon.svg','/manifest.webmanifest']);
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith('krikbuzz-')&&key!==SHELL&&key!==DATA)await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==self.location.origin||request.headers.has('authorization'))return;
  if(request.mode==='navigate') {
    event.respondWith(fetch(request).catch(()=>caches.match('/')));
    return;
  }
  const publicScore=/^\/api\/(?:live-matches|matches)(?:\/[a-z0-9-]+(?:\/(?:balls|scorecard))?)?$/i.test(url.pathname);
  if(publicScore) {
    event.respondWith((async()=>{
      const cache=await caches.open(DATA);
      try{const response=await fetch(request);if(response.ok)await cache.put(request,response.clone());return response}
      catch{ return (await cache.match(request))??new Response('Scorecard unavailable offline',{status:503}) }
    })());
  } else if(url.pathname.startsWith('/assets/')) {
    event.respondWith(caches.match(request).then(hit=>hit??fetch(request)));
  }
});
self.addEventListener('push',event=>{
  let data={title:'Krikbuzz Live',body:'A wicket just fell.'};
  try{data={...data,...event.data.json()}}catch{}
  event.waitUntil(self.registration.showNotification(data.title,{body:data.body,icon:'/icon.svg',data:{matchId:data.matchId}}));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const id=event.notification.data?.matchId;
  const url='/?match='+encodeURIComponent(typeof id==='string'?id:'demo');
  event.waitUntil(self.clients.openWindow(url));
});
