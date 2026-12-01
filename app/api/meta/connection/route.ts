import {paidSourceSession} from '../../../../lib/competitors/auth';
import {connectionStatus,mayConnect,oauthConfigured,callbackUrl} from '../../../../lib/meta/connection';
import {discoverMonitorAccounts} from '../../../../lib/monitoring/provider';
import {getAdAccounts} from '../../../../lib/meta/read';
import {enrollAccount,monitoredClients} from '../../../../lib/monitoring/assignments';
import {MonitorConflict} from '../../../../lib/monitoring/store';
const reply=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET(){
  const email=(await paidSourceSession())?.user?.email;
  if(!email)return reply({error:'Sign in to view the Meta connection.'},401);
  try{
    const [connection,assigned]=await Promise.all([connectionStatus(),monitoredClients()]);
    const accounts=await discoverMonitorAccounts(assigned.map(a=>a.accountId)).catch(()=>null);
    const accessibleIds=new Set(accounts?.map(a=>a.id));
    return reply({connection,canManage:mayConnect(email),callback:oauthConfigured()?callbackUrl().href:null,reachable:accounts!==null,
      available:accounts?.filter(a=>!assigned.some(s=>s.accountId===a.id)).map(a=>({id:a.id,name:a.name}))||[], assigned:assigned.length,assignedAccessible:accounts ? assigned.filter(a=>accessibleIds.has(a.accountId)).length : null});
  }catch{return reply({error:'Unable to read the workspace connection.'},503);}
}
export async function POST(request:Request){
  const email=(await paidSourceSession())?.user?.email;
  if(!email||!mayConnect(email)||request.headers.get('origin')!==new URL(request.url).origin)return reply({error:'Connection administrator required.'},403);
  const body=await request.json().catch(()=>null);
  if(!body||typeof body.id!=='string'||!/^act_\d+$/.test(body.id)||typeof body.allowEditing!=='boolean')return reply({error:'Choose an accessible ad account.'},400);
  try{
    const account=(await getAdAccounts()).find(a=>a.id===body.id);
    if(!account)return reply({error:'Meta did not grant this account.'},403);
    await enrollAccount(account,email,body.allowEditing);
    return reply({id:account.id});
  }catch(e){return reply({error:'The account enrollment could not be saved. Reload and retry.'},e instanceof MonitorConflict?409:503);}
}
