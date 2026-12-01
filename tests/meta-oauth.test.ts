import {beforeEach,afterEach,expect,it,vi} from 'vitest';
const storage=vi.hoisted(()=>({read:vi.fn(),write:vi.fn()}));
vi.mock('../lib/monitoring/store',()=>({readPrivate:storage.read,writePrivate:storage.write}));
beforeEach(()=>{vi.resetModules();vi.resetAllMocks();vi.stubEnv('NEXTAUTH_URL','https://ads.example');vi.stubEnv('NEXTAUTH_SECRET','test-secret');vi.stubEnv('BLOB_READ_WRITE_TOKEN','test-storage');vi.stubEnv('METRIXMATE_ADS_APP_SECRET','private-app-value');storage.read.mockResolvedValue({value:null,version:null});});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
it('binds callback to actor and state before contacting Meta',async()=>{
  const auth=await import('../lib/meta/connection');const attempt=await auth.beginLogin('owner');const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
  expect(attempt.redirect.searchParams.get('client_id')).toBe('759145249967944');
  expect(attempt.redirect.searchParams.get('scope')).toBe('ads_read');
  await expect(auth.finishLogin('other',attempt.cookie,attempt.redirect.searchParams.get('state')!,'code')).rejects.toThrow();
  await expect(auth.finishLogin('owner',attempt.cookie,'incorrect','code')).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();expect(storage.write).not.toHaveBeenCalled();
});
it('uses a verified encrypted grant for background reads and rejects expired authorization',async()=>{
  const auth=await import('../lib/meta/connection');const attempt=await auth.beginLogin('owner');
  vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(Response.json({access_token:'short'})).mockResolvedValueOnce(Response.json({access_token:'long-value'})).mockResolvedValueOnce(Response.json({data:{app_id:'759145249967944',is_valid:true,scopes:['ads_read'],expires_at:Math.floor(Date.now()/1000)+180}})));
  await auth.finishLogin('owner',attempt.cookie,attempt.redirect.searchParams.get('state')!,'code');
  const grant=storage.write.mock.calls[0][1];expect(JSON.stringify(grant)).not.toContain('long-value');
  storage.read.mockResolvedValue({value:grant,version:'new'});expect(await auth.metaAccessToken()).toBe('long-value');
  vi.stubEnv('META_SYSTEM_USER_TOKEN','editor-value');expect(auth.editingAccessToken()).toBe('editor-value');
  vi.resetModules();storage.read.mockResolvedValue({value:{...grant,expiresAt:1},version:'new'});vi.stubEnv('META_SYSTEM_USER_TOKEN','fallback');await expect((await import('../lib/meta/connection')).metaAccessToken()).rejects.toThrow('expired');
});
