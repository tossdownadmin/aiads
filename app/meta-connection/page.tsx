'use client';
import {useEffect,useState} from 'react';
import {signIn} from 'next-auth/react';
import WorkspaceShell from '../workspace-shell';
import type {ConnectionStatus} from '../../lib/meta/connection';
import '../monitoring/monitor.css';
type View={connection:ConnectionStatus;canManage:boolean;reachable:boolean;callback:string|null;available:{id:string;name:string}[];assigned:number;assignedAccessible:number|null};
export default function MetaConnection(){
  const [view,setView]=useState<View|null>(null),[message,setMessage]=useState(''),[sign,setSign]=useState(false),[account,setAccount]=useState(''),[editing,setEditing]=useState(false),[busy,setBusy]=useState(false);
  async function load(){
    try{const response=await fetch('/api/meta/connection',{cache:'no-store'});if(response.status===401){setSign(true);return;}
      if(!response.ok)throw Error();setView(await response.json());}catch{setMessage('Could not load the connection. Reload this page to retry.');}
  }
  useEffect(()=>{void load();const result=new URLSearchParams(location.search).get('result');if(result)setMessage(result==='connected'?'Meta authorization saved.':'Connection incomplete. Check the app settings and approved permissions, then reconnect.');},[]);
  async function enroll(){
    setBusy(true);
    try{const r=await fetch('/api/meta/connection',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:account,allowEditing:editing})});
      if(!r.ok)throw Error();setMessage('Account added. The next scheduled check includes it.');setAccount('');setEditing(false);await load();}
    catch{setMessage('Account could not be added. Check access and try again.');}finally{setBusy(false);}
  }
  return <WorkspaceShell active="home" status="Workspace settings" accessLabel="Meta connection"><main className="mo-workspace">
    <header className="mo-hero"><div><h1>Meta connection</h1><p>Authorize the workspace and choose which accounts to monitor.</p></div><a className="mo-secondary" href="/">Monitoring</a></header>
    {message&&<p role="status" className="mo-notice">{message}</p>}
    {sign?<button className="mo-primary" onClick={()=>void signIn('google',{callbackUrl:'/meta-connection'})}>Sign in to your workspace</button>:view?<>
    <section className="mo-panel mo-connect"><h2>Advertising data access</h2><p>{view.connection.mode==='oauth'?'MetrixMate Ads Connector':view.connection.mode==='server'?'Existing server connection · MetrixMate OAuth pending':'Awaiting Meta authorization'} · {view.assignedAccessible===null?'Account list unavailable':view.assignedAccessible+' of '+view.assigned+' assigned accounts accessible'}</p>
    {view.connection.expiresAt&&<p>Authorization expires {new Date(view.connection.expiresAt).toLocaleString()}</p>}
    {view.canManage&&view.connection.configured?<form method="post" action="/api/meta/connection/start"><button className="mo-primary">{view.connection.mode==='oauth'?'Reconnect MetrixMate':'Connect MetrixMate'}</button></form>:
    <p>{view.connection.configured?'A workspace connection administrator can authorize Meta.':'Set the MetrixMate Ads Connector app secret in the production environment to enable reporting OAuth.'}</p>}
    </section>
    {view.canManage&&view.available.length>0&&<section className="mo-panel mo-connect"><h2>Add an ad account</h2><label>Available in Meta <select value={account} onChange={e=>setAccount(e.target.value)}><option value="">Select account</option>{view.available.map(a=><option key={a.id} value={a.id}>{a.name} · {a.id}</option>)}</select></label>
    <label><input type="checkbox" checked={editing} onChange={e=>setEditing(e.target.checked)}/> Allow reviewed campaign changes on this account</label><button className="mo-primary" disabled={busy||!account} onClick={()=>void enroll()}>Add to monitoring</button></section>}
    </>:!message&&<p>Loading connection…</p>}
  </main></WorkspaceShell>;
}
