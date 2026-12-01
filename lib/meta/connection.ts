import {createCipheriv, createDecipheriv, createHash, randomBytes} from 'node:crypto';
import {readPrivate, writePrivate} from '../monitoring/store';

const metrixMateAppId = '759145249967944';
const connectionPath = 'meta/connection/v1.json';
const version = () => process.env.META_API_VERSION || 'v27.0';
export const oauthConfigured = () => Boolean(process.env.METRIXMATE_ADS_APP_SECRET && process.env.NEXTAUTH_SECRET && process.env.NEXTAUTH_URL);
export const metaConfigured = () => oauthConfigured() || Boolean(process.env.META_SYSTEM_USER_TOKEN);
export function mayConnect(email: string) {
  const users = (process.env.AUTH_ALLOWED_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const admins = process.env.META_CONNECTION_ADMINS?.split(',').map(s => s.trim().toLowerCase()) || (users.length === 1 ? users : []);
  return users.includes(email.toLowerCase()) && admins.includes(email.toLowerCase());
}
export function callbackUrl() {
  const url = new URL('/api/meta/connection/callback', process.env.NEXTAUTH_URL);
  if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') throw Error('A secure callback URL is required.');
  return url;
}
function encryptionKey(purpose: string) {
  if (!process.env.NEXTAUTH_SECRET) throw Error('Connection encryption unavailable.');
  return createHash('sha256').update('aiads-meta-v1/' + purpose + '/' + process.env.NEXTAUTH_SECRET).digest();
}
export function seal(value: string, purpose: string) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', encryptionKey(purpose), iv);
  const bytes = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, bytes, cipher.getAuthTag()].map(x => x.toString('base64url')).join('.');
}
export function unseal(value: string, purpose: string) {
  const [iv, bytes, tag] = value.split('.').map(x => Buffer.from(x, 'base64url'));
  const cipher = createDecipheriv('aes-256-gcm', encryptionKey(purpose), iv);
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(bytes), cipher.final()]).toString('utf8');
}
type Grant = {appId: string; token: string; scopes: string[]; expiresAt: number | null; connectedAt: string};
export type ConnectionStatus = {mode: 'oauth'|'server'|'missing'; configured: boolean; expiresAt: number|null; expired: boolean; connectedAt?: string};
const readGrant = () => readPrivate<Grant>(connectionPath);
let recent: {until:number; grant:Grant|null; appId:string} | null = null;
async function currentGrant() {
  if (!process.env.BLOB_READ_WRITE_TOKEN || !process.env.NEXTAUTH_SECRET) return null;
  const appId = metrixMateAppId;
  if (recent && recent.appId === appId && recent.until > Date.now()) return recent.grant;
  const {value} = await readGrant();
  if (value && (value.appId !== appId || !value.scopes.includes('ads_read'))) throw Error('Reconnect the configured Meta app.');
  recent = {until:Date.now()+15000, grant:value, appId};
  return value;
}
export async function connectionStatus(): Promise<ConnectionStatus> {
  const grant = await currentGrant();
  return {mode: grant ? 'oauth' : process.env.META_SYSTEM_USER_TOKEN ? 'server' : 'missing',
    configured:oauthConfigured(), connectedAt:grant?.connectedAt, expiresAt:grant?.expiresAt ?? null,
    expired:!!grant?.expiresAt && grant.expiresAt <= Date.now()};
}
export function editingAccessToken() {
  const token = process.env.META_SYSTEM_USER_TOKEN;
  if (!token) throw Error('The campaign editing connection is unavailable.');
  return token;
}
export async function metaAccessToken() {
  const grant = await currentGrant();
  if (grant) {
    if (grant.expiresAt && grant.expiresAt <= Date.now()) throw Error('Reconnect the expired Meta authorization.');
    return unseal(grant.token, 'grant');
  }
  if (!process.env.META_SYSTEM_USER_TOKEN) throw Error('Meta authorization required.');
  return process.env.META_SYSTEM_USER_TOKEN;
}
type LoginAttempt = {state:string; email:string; expiry:number; previous:string|null; redirect:string};
export async function beginLogin(email:string) {
  const redirect = callbackUrl().href, state = randomBytes(32).toString('base64url');
  const attempt:LoginAttempt = {state,email,redirect,expiry:Date.now()+600000,previous:(await readGrant()).version};
  const url = new URL('https://www.facebook.com/' + version() + '/dialog/oauth');
  url.search = new URLSearchParams({client_id:metrixMateAppId,redirect_uri:redirect,response_type:'code',state,
    ...(process.env.METRIXMATE_ADS_LOGIN_CONFIG_ID ? {config_id:process.env.METRIXMATE_ADS_LOGIN_CONFIG_ID} : {scope:'ads_read'})}).toString();
  return {redirect:url, cookie:seal(JSON.stringify(attempt),'login')};
}
async function exchange(params: Record<string,string>) {
  const response = await fetch('https://graph.facebook.com/'+version()+'/oauth/access_token',{
    method:'POST',body:new URLSearchParams({...params,client_id:metrixMateAppId,client_secret:process.env.METRIXMATE_ADS_APP_SECRET!}),
    signal:AbortSignal.timeout(12000),cache:'no-store'});
  const data=await response.json();
  if (!response.ok || typeof data.access_token !== 'string' || !data.access_token) throw Error('Meta authorization exchange failed.');
  return data.access_token as string;
}
export async function finishLogin(email:string, cookie:string, state:string, code:string) {
  const attempt:LoginAttempt = JSON.parse(unseal(cookie,'login'));
  if (!state || !code || attempt.state !== state || attempt.email !== email || attempt.expiry < Date.now() || attempt.redirect !== callbackUrl().href) throw Error('Invalid login attempt.');
  const short = await exchange({code,redirect_uri:attempt.redirect});
  const token = await exchange({grant_type:'fb_exchange_token',fb_exchange_token:short});
  const debug = new URL('https://graph.facebook.com/'+version()+'/debug_token');
  debug.searchParams.set('input_token',token);
  const response = await fetch(debug,{headers:{Authorization:'Bearer '+metrixMateAppId+'|'+process.env.METRIXMATE_ADS_APP_SECRET},signal:AbortSignal.timeout(12000),cache:'no-store'});
  const {data} = await response.json();
  if (!response.ok || !data?.is_valid || data.app_id !== metrixMateAppId || !Array.isArray(data.scopes) || !data.scopes.includes('ads_read')) throw Error('Meta did not grant ad account access.');
  const expirations=[data.expires_at,data.data_access_expires_at].filter((n):n is number=>typeof n==='number' && n>0);
  const expiresAt=expirations.length ? Math.min(...expirations)*1000 : null;
  if (expiresAt!==null && expiresAt<=Date.now()) throw Error('Authorization expired.');
  const grant:Grant={appId:data.app_id,token:seal(token,'grant'),expiresAt,scopes:data.scopes,connectedAt:new Date().toISOString()};
  await writePrivate(connectionPath,grant,attempt.previous);
  recent=null;
}
