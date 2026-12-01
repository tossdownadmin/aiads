import {activeClients} from '../../config/active-clients';
import {readPrivate,writePrivate} from './store';
import type {MetaAccount} from '../meta/read';

type Assignment = {accountId:string; name:string; addedAt:string; addedBy:string; allowEditing:boolean};
const path='monitoring/assigned-additions/v1.json';
export async function additionalAccounts() {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return [];
  return (await readPrivate<Assignment[]>(path)).value || [];
}
export async function monitoredClients() {
  return [...activeClients,...await additionalAccounts()];
}
export async function enrollAccount(account:MetaAccount, email:string, allowEditing:boolean) {
  if(activeClients.some(c=>c.accountId===account.id)) throw Error('This account already belongs to the assigned portfolio.');
  const current=await readPrivate<Assignment[]>(path), rows=current.value || [];
  const next={accountId:account.id,name:account.name,addedBy:email,addedAt:new Date().toISOString(),allowEditing};
  await writePrivate(path,[...rows.filter(r=>r.accountId!==account.id),next],current.version);
}
