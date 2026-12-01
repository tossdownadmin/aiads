import {accountToday} from '../reports/model';
import type {MetaAccount} from '../meta/read';
import {decimal,compare} from './decimal';
import {discoverMonitorAccounts,readMonitorSource} from './provider';
import {monitoredClients} from './assignments';
import {MonitorConflict,readPrivate,writePrivate} from './store';
import type {Source} from './types';

type HourlySource = {day:string; spend:string|null; impressions:string|null; currency:string; timezone:string; observedAt:string};
export type HourlyAccount = {id:string; name:string; status:'attention'|'delivering'|'waiting'|'no-campaigns'|'limited'; alert:string; today:HourlySource|null; recommendations?:{campaignId:string;campaign:string;title:string;message:string}[]|null; rejected:string[]; active:number|null; lastSuccessAt:string|null; checkedAt:string};
export type HourlyRun = {trigger?:'manual'|'scheduled';slot:string; startedAt:string; completedAt:string; rows:HourlyAccount[]};
const latestPath='monitoring/hourly/latest-v1.json',lockPath='monitoring/hourly/lock-v1.json';
const currentHourly=()=>readPrivate<HourlyRun>(latestPath);
export async function latestHourly(){return (await currentHourly()).value;}
function cleanCount(value:unknown) {
  const result=decimal(value);
  return result && /^\d+$/.test(result) ? result : null;
}
export function hourlyAccount(account:MetaAccount,day:string,at:string,insights:Source,campaigns:Source,ads:Source):HourlyAccount {
  const rows=insights.data, row=rows?.length===1?rows[0]:null;
  const identifies=(r:Record<string,unknown>)=>r.account_id===account.id.slice(4);
  const spend=decimal(row?.spend),impressions=cleanCount(row?.impressions);
  const total=row && identifies(row) && row.account_currency===account.currency && row.date_start===day && row.date_stop===day && spend!==null && compare(spend,'0')>=0 && impressions!==null
    ? {day,spend,impressions,currency:account.currency,timezone:account.timezone!,observedAt:insights.retrievedAt}:null;
  const entities=(source:Source)=>source.data?.every(r=>identifies(r)&&typeof r.id==='string'&&/^\d+$/.test(r.id)&&typeof r.effective_status==='string') &&
    new Set(source.data.map(r=>r.id)).size===source.data.length ? source.data : null;
  const inventory=entities(campaigns),policy=entities(ads);
  const rejected=policy?.filter(r=>r.effective_status==='DISAPPROVED').map(r=>String(r.name||r.id)) || [];
  const active=inventory?.filter(r=>r.effective_status==='ACTIVE').length??null;
  const coverage=!!inventory && !!policy && !!rows && (rows.length===0||!!total);
  let status:HourlyAccount['status']='limited',alert='Source coverage incomplete';
  if(Number.isInteger(account.status)&&account.status>0&&account.status!==1){status='attention';alert='Account status '+account.status+' · check delivery restrictions';}
  else if(rejected.length){status='attention';alert=rejected.length+' disapproved '+(rejected.length===1?'ad':'ads')+' · review in Campaigns';}
  else if(coverage && account.status===1) {
    if(inventory!.length===0){status='no-campaigns';alert='No current campaigns · prepare a launch';}
    else if(total && compare(total.impressions,'0')>0){status='delivering';alert=active?'Impressions reported today':'Delivered earlier today · no active campaigns now';}
    else {status='waiting';alert=active?'Active campaign · delivery not yet evidenced today':'No active campaigns';}
  }
  return {id:account.id,name:account.name,status,alert,today:total,active,rejected,checkedAt:at,lastSuccessAt:coverage?at:null};
}
async function sample(account:MetaAccount) {
  const at=new Date().toISOString(),day=accountToday(account.timezone,new Date(at)),id=account.id,signal=AbortSignal.timeout(18000);
  const [insights,campaigns,ads,advice]=await Promise.all([
    readMonitorSource({path:id+'/insights',params:{fields:'account_id,account_currency,date_start,date_stop,spend,impressions',level:'account',time_range:JSON.stringify({since:day,until:day}),limit:'2'}},signal),
    readMonitorSource({path:id+'/campaigns',params:{fields:'id,account_id,effective_status',limit:'200'}},signal),
    readMonitorSource({path:id+'/ads',params:{fields:'id,name,account_id,effective_status',effective_status:JSON.stringify(['DISAPPROVED']),limit:'100'}},signal),
    readMonitorSource({path:id+'/campaigns',params:{fields:'id,name,account_id,recommendations',limit:'100'}},signal),
  ]);
  const validCampaigns = advice.data?.every(row=>row.account_id===id.slice(4) && /^\d+$/.test(String(row.id)));
  const recommendations = validCampaigns ? advice.data!.flatMap(row=>
    (Array.isArray(row.recommendations)?row.recommendations:[]).filter(r=>r && (typeof r.title==='string'||typeof r.message==='string')).map(r=>({campaignId:String(row.id),campaign:String(row.name||row.id),title:String(r.title||'Meta recommendation'),message:typeof r.message==='string'?r.message:''}))) : [];
  const coverageComplete = !!validCampaigns && advice.data!.every(row=>Array.isArray(row.recommendations));
  return {...hourlyAccount(account,day,at,insights,campaigns,ads),recommendations:recommendations.length || coverageComplete ? recommendations : null};
}
export async function syncHourly(trigger:'manual'|'scheduled'='manual') {
  let stage='read latest';
  try {
    return await collectHourly(trigger,value=>{stage=value;});
  } catch(error) {
    const kind=error instanceof Error ? error.constructor.name : 'UnknownError';
    // Report stage and provider error class without tokens, account data or URLs.
    console.error('Hourly monitoring failed',{stage,kind});
    throw error;
  }
}
async function collectHourly(trigger:'manual'|'scheduled',stage:(value:string)=>void) {
  const now=new Date(),slot=now.toISOString().slice(0,13);
  const previous=await currentHourly();
  if(previous.value?.slot===slot)return {status:'already_checked',run:previous.value};
  stage('read lease');
  const lock=await readPrivate<{until:number}>(lockPath);
  if(lock.value && lock.value.until>Date.now())return {status:'running'};
  let lease:string;
  stage('claim lease');
  try{lease=await writePrivate(lockPath,{until:Date.now()+305000},lock.version);}
  catch(e){if(e instanceof MonitorConflict)return {status:'running'};throw e;}
  try {
    stage('read current receipt');
    const baseline=await currentHourly();
    if(baseline.value && baseline.value.slot>=slot)return {status:'already_checked',run:baseline.value};
    stage('load assignments');
    const clients=await monitoredClients(), accounts=await discoverMonitorAccounts(clients.map(c=>c.accountId)).catch(()=>null);
    const rows:HourlyAccount[]=[];
    let cursor=0;
    await Promise.all(Array.from({length:3},async()=>{
      while(cursor<clients.length){
        const client=clients[cursor++],account=accounts?.find(a=>a.id===client.accountId);
        const result=account ? await sample(account).catch(()=>null):null;
        const prior=baseline.value?.rows.find(r=>r.id===client.accountId);
        rows.push(result ? {...result,lastSuccessAt:result.lastSuccessAt??prior?.lastSuccessAt??null} :
          {id:client.accountId,name:client.name,status:'limited',alert:!accounts?'Meta connection unavailable':account?'Hourly source read failed':'Assigned account unavailable from Meta · check asset access',today:null,active:null,rejected:[],lastSuccessAt:prior?.lastSuccessAt??null,checkedAt:new Date().toISOString()});
      }
    }));
    rows.sort((a,b)=>a.name.localeCompare(b.name));
    const run:HourlyRun={trigger,slot,startedAt:now.toISOString(),completedAt:new Date().toISOString(),rows};
    // A retry may find the immutable receipt after a failure publishing the latest pointer.
    stage('read hourly receipt');
    const path='monitoring/hourly/runs/'+slot+'.json',saved=await readPrivate<HourlyRun>(path);
    stage('save hourly receipt');
    if(!saved.value)await writePrivate(path,run);
    const published=saved.value||run;
    stage('publish latest receipt');
    await writePrivate(latestPath,published,baseline.version);
    return {status:published.rows.some(r=>r.lastSuccessAt!==r.checkedAt||r.status==='limited')?'partial':'complete',run:published};
  } finally {await writePrivate(lockPath,{until:0},lease).catch(()=>undefined);}
}
