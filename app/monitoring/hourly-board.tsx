'use client';
import {useCallback,useEffect,useState} from 'react';
import type {HourlyRun,HourlyAccount} from '../../lib/monitoring/hourly';
import type {PortfolioEntry} from '../../lib/monitoring/types';
import {campaignReviewLink} from '../../lib/monitoring/workflow';
import {evidenceValue,issueState,staleSnapshot} from '../../lib/monitoring/presentation';

const clock=(at:string)=>new Date(at).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const priority={attention:0,limited:1,waiting:2,'no-campaigns':3,delivering:4};
function Outcome({entry}:{entry?:PortfolioEntry}) {
  const snap=entry?.snapshot;
  if(!snap||staleSnapshot(snap)||snap.integrity!=='verified')return <span>Comparable evidence unavailable</span>;
  const wins=snap.campaignOutcomes?.filter(c=>c.improvedCost)||[];
  if(!wins.length)return <span>No verified cost improvement in this snapshot</span>;
  return <>{wins.map(c=>{
    const current=snap.evidence.find(f=>f.id===c.costId),prior=snap.evidence.find(f=>f.id===c.previousCostId);
    return <div key={c.id}><a href={'/campaigns?account='+entry!.id+'&kind=campaign&entity='+c.id}>{c.name}</a><small>{current?.label} · {evidenceValue(prior)} → {evidenceValue(current)}</small></div>;
  })}</>;
}
function Signal({row,entry,late}:{row:HourlyAccount;entry?:PortfolioEntry;late:boolean}) {
  const snap=entry?.snapshot;
  const finding=entry && snap && !staleSnapshot(snap) ? snap.findings.filter(f=>['open','in_progress'].includes(issueState(entry.notes[f.id]?.value))).sort((a,b)=>({critical:0,high:1,medium:2}[a.priority]-{critical:0,high:1,medium:2}[b.priority]))[0]:null;
  const target='/campaigns?account='+row.id;
  return <><strong>{row.alert}</strong>{late&&<small>Earlier hourly observation</small>}
    {row.rejected.length>0&&<small>{row.rejected.join(', ')}</small>}
    {finding && snap && <a href={campaignReviewLink(snap,finding)}>{finding.title} →</a>}
    {row.recommendations?.length ? <details><summary>{row.recommendations.length} Meta recommendation{row.recommendations.length===1?'':'s'}</summary>{row.recommendations.map((r,i)=><p key={r.campaignId+':'+i}><a href={target+'&kind=campaign&entity='+r.campaignId}>{r.campaign} · {r.title}</a><small>{r.message}</small></p>)}</details>:row.recommendations===null?<small>Meta recommendations unavailable</small>:null}
  </>;
}
export default function HourlyBoard({entries}:{entries:PortfolioEntry[]}) {
  const [run,setRun]=useState<HourlyRun|null>(null),[scheduled,setScheduled]=useState(false),[ready,setReady]=useState(false),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[filter,setFilter]=useState('all');
  const load=useCallback(async(signal?:AbortSignal)=>{
    try{const res=await fetch('/api/monitoring/hourly',{cache:'no-store',signal});
      if(!res.ok)throw Error();const data=await res.json();if(!signal?.aborted){setScheduled(data.scheduled);setRun(data.run);setMessage('');setReady(true);}}
    catch{if(!signal?.aborted){setMessage('Hourly status could not be loaded.');setReady(true);}}
  },[]);
  useEffect(()=>{const controller=new AbortController();const refresh=()=>{if(!document.hidden)void load(controller.signal);};
    refresh();const timer=setInterval(refresh,60000);document.addEventListener('visibilitychange',refresh);
    return()=>{controller.abort();clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};},[load]);
  async function check(){
    setBusy(true);try{const res=await fetch('/api/monitoring/hourly',{method:'POST'});if(!res.ok)throw Error();
      const data=await res.json();if(data.run)setRun(data.run);setMessage(data.status==='running'?'A check is in progress.':data.status==='already_checked'?'This hour already has a saved check.':'Hourly check saved.');}
    catch{setMessage('The check could not be saved. Retry the connection.');}finally{setBusy(false);}
  }
  const late=!!run&&Date.now()-Date.parse(run.completedAt)>90*60000;
  const rows=(run?.rows||[]).filter(r=>filter==='all'||(filter==='action'?['attention','limited','waiting'].includes(r.status):r.status==='no-campaigns')).sort((a,b)=>priority[a.status]-priority[b.status]||a.name.localeCompare(b.name));
  return <section className="mo-panel mo-accounts hourly-board"><div className="mo-section-heading"><div><h2>Hourly account review</h2><p>{run?'Last check '+clock(run.completedAt)+' · '+run.rows.length+' accounts'+(run.trigger==='scheduled'?' · Automatic check':run.trigger==='manual'?' · Manual check':''):ready?'Awaiting the first saved check':'Loading hourly results…'}{late?' · Refresh overdue':''}{ready?' · '+(scheduled?'Scheduled at five past each hour, UTC':'Schedule unavailable'):''}</p></div>
    <div className="hourly-tools"><select aria-label="Hourly review filter" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All accounts</option><option value="action">Needs attention</option><option value="new">No campaigns</option></select><button className="mo-secondary" disabled={busy||!ready} onClick={()=>void check()}>{busy?'Checking…':'Check now'}</button></div></div>
    {message&&<p className="hourly-message" role="status">{message}</p>}{run&&<div className="mo-table-scroll"><table><thead><tr><th>Account</th><th>Today so far</th><th>Needs review</th><th>Improved cost per result</th><th>Action</th></tr></thead><tbody>{rows.map(row=>{
      const entry=entries.find(e=>e.id===row.id),snapshot=entry?.snapshot;
      return <tr key={row.id}><td><strong>{row.name}</strong><small>{clock(row.checkedAt)}</small></td>
        <td>{row.today?<><strong>{row.today.currency} {row.today.spend}</strong><small>{row.today.impressions} impressions</small><small>{row.today.day} · {row.today.timezone}</small></>:<span>Not reported</span>}</td>
        <td><Signal row={row} entry={entry} late={late}/></td><td><Outcome entry={entry}/>{snapshot&&!staleSnapshot(snapshot)&&<small>{snapshot.window.since} – {snapshot.window.until} vs. {snapshot.previousWindow.since} – {snapshot.previousWindow.until}</small>}</td>
        <td><a className="mo-secondary" href={'/campaigns?account='+row.id}>{row.status==='no-campaigns'?'Prepare launch':'Open campaigns'}</a></td></tr>;
    })}</tbody></table>{!rows.length&&<p className="hourly-message">No accounts in this filter.</p>}</div>}</section>;
}
