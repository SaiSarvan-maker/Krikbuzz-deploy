import React, { useState } from 'react';

type SpeechResult={results:ArrayLike<ArrayLike<{transcript:string}>>};
type Recognition={lang:string;onresult:((event:SpeechResult)=>void)|null;onend:(()=>void)|null;
  onerror:(()=>void)|null;start:()=>void};
type SpeechWindow=Window & {SpeechRecognition?:new()=>Recognition;webkitSpeechRecognition?:new()=>Recognition};

export function VoiceInput({onText}:{onText:(text:string)=>void}) {
  const [status,setStatus]=useState('');
  function listen() {
    const w=window as SpeechWindow, Constructor=w.SpeechRecognition??w.webkitSpeechRecognition;
    if(!Constructor){setStatus('Voice input is unavailable in this browser.');return;}
    const recognition=new Constructor();
    recognition.lang='en-IN';
    recognition.onresult=e=>{onText(e.results[0][0].transcript);setStatus('Question ready to send.')};
    recognition.onerror=()=>setStatus('Microphone unavailable.');
    recognition.onend=()=>setStatus(s=>s==='Listening…'?'Listening ended.':s);
    try{recognition.start();setStatus('Listening…')}catch{setStatus('Microphone unavailable.')}
  }
  return <div><button type="button" onClick={listen}>Voice question</button>{status&&<small role="status">{status}</small>}</div>;
}

function keyBytes(key:string):Uint8Array<ArrayBuffer> {
  const raw=atob((key+'='.repeat((4-key.length%4)%4)).replace(/-/g,'+').replace(/_/g,'/'));
  return Uint8Array.from(raw,c=>c.charCodeAt(0));
}
export function WicketNotifications({matchId,token}:{matchId:string;token:string}) {
  const [status,setStatus]=useState('');
  async function change(enable:boolean) {
    try {
      if(!token)throw Error('Sign in to manage wicket alerts.');
      if(!('serviceWorker' in navigator)||!('PushManager' in window))throw Error('Push notifications are unavailable in this browser.');
      const config=await (await fetch('/api/push/config')).json();
      if(!config.enabled)throw Error('Server push keys are not configured.');
      if(!await navigator.serviceWorker.getRegistration())throw Error('Build the app and open its secure site before enabling push.');
      const registration=await navigator.serviceWorker.ready;
      const existing=await registration.pushManager.getSubscription();
      const sub=enable?(existing??await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:keyBytes(config.publicKey)})):existing;
      if(!sub){setStatus('No subscription found.');return;}
      const response=await fetch('/api/push/'+(enable?'subscribe':'unsubscribe'),{
        method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},
        body:JSON.stringify({matchId,subscription:sub.toJSON(),endpoint:sub.endpoint})
      });
      if(!response.ok)throw Error((await response.json()).error??'Could not update alerts.');
      setStatus(enable?'Wicket alerts enabled for this match.':'Wicket alerts disabled for this match.');
    } catch(e){setStatus(e instanceof Error?e.message:'Could not update alerts.')}
  }
  return <div><button type="button" onClick={()=>void change(true)}>Enable wicket alerts</button>
    <button type="button" onClick={()=>void change(false)}>Disable alerts</button>{status&&<small role="status">{status}</small>}</div>;
}
