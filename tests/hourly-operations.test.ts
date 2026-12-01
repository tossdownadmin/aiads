import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {hourlyAccount,syncHourly} from '../lib/monitoring/hourly';
import type {Source} from '../lib/monitoring/types';
const mocks=vi.hoisted(()=>({discover:vi.fn(),source:vi.fn(),read:vi.fn(),write:vi.fn()}));
vi.mock('../lib/monitoring/provider',()=>({discoverMonitorAccounts:mocks.discover,readMonitorSource:mocks.source}));
vi.mock('../lib/monitoring/store',()=>({readPrivate:mocks.read,writePrivate:mocks.write,MonitorConflict:class extends Error{}}));
vi.mock('../lib/monitoring/assignments',()=>({monitoredClients:async()=>[{accountId:'act_123',name:'Test'}]}));
const at='2026-12-02T01:05:00Z',day='2026-12-01',account={id:'act_123',name:'Test',currency:'USD',status:1,timezone:'America/New_York'};
function source(data:Source['data']):Source {return {state:data?'available':'unavailable',path:'test',params:{},retrievedAt:at,data};}
const row={account_id:'123',account_currency:'USD',date_start:day,date_stop:day,spend:'21.40',impressions:'312'};
const active=source([{account_id:'123',id:'456',effective_status:'ACTIVE'}]);
it('ties each intraday number to the exact account, currency and local day',()=>{
  const sample=(insights:Source)=>hourlyAccount(account,day,at,insights,active,source([]));
  expect(sample(source([row]))).toMatchObject({status:'delivering',today:{spend:'21.4',impressions:'312',day}});
  for(const mismatch of [{account_id:'999'},{account_currency:'CAD'},{date_start:'2026-12-02'},{impressions:'-1'},{spend:'-1'}])expect(sample(source([{...row,...mismatch}]))).toMatchObject({status:'limited',today:null});
  expect(sample(source([]))).toMatchObject({status:'waiting',today:null});
  expect(sample(source(null))).toMatchObject({status:'limited',today:null});
  expect(sample(source([{...row,spend:'0',impressions:'0'}])).today?.spend).toBe('0');
});
it('distinguishes empty inventory, unavailable inventory, and disapproved delivery',()=>{
  expect(hourlyAccount(account,day,at,source([]),source([]),source([])).status).toBe('no-campaigns');
  expect(hourlyAccount(account,day,at,source([]),source(null),source([])).status).toBe('limited');
  expect(hourlyAccount(account,day,at,source([row]),active,source([{id:'67',account_id:'123',name:'Test ad',effective_status:'DISAPPROVED'}]))).toMatchObject({status:'attention',rejected:['Test ad']});
});
it('saves one hourly receipt, skips duplicate collection and surfaces a later loss of access',async()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date(at));
  const store=new Map<string,unknown>();
  mocks.read.mockImplementation(async p=>({value:store.get(p)||null,version:store.has(p)?'etag':null}));
  mocks.write.mockImplementation(async(p,v)=>{store.set(p,v);return 'etag';});
  mocks.discover.mockResolvedValue([account]);
  mocks.source.mockImplementation(async q=>q.path.endsWith('/insights')?source([row]):source([]));
  expect((await syncHourly()).status).toBe('complete');
  expect((await syncHourly()).status).toBe('already_checked');
  expect(mocks.discover).toHaveBeenCalledTimes(1);
  vi.setSystemTime(new Date('2026-12-02T02:05:00Z'));mocks.discover.mockRejectedValue(Error('permission'));
  expect((await syncHourly()).run?.rows[0]).toMatchObject({status:'limited',today:null,lastSuccessAt:new Date(at).toISOString()});
});
afterEach(()=>{vi.useRealTimers();vi.clearAllMocks();});
