import {metaConfigured} from '../../../../lib/meta/connection';
import { NextResponse } from 'next/server';
import { getAdAccounts } from '../../../../lib/meta/read';
import { verifyAdminSession } from '../../../../lib/auth';
import { activePortfolio } from '../../../../config/active-clients';
export const runtime='nodejs';
export async function GET(){
  if(!await verifyAdminSession()) return NextResponse.json({error:'Unauthorized'},{status:401});
  if(!metaConfigured()) return NextResponse.json({error:'Connect Meta in the workspace settings.'},{status:503});
  try{const accounts=await getAdAccounts();return NextResponse.json({accounts,portfolio:activePortfolio(accounts)},{headers:{'Cache-Control':'private, no-store'}})}
  catch(error){console.error('Meta account lookup failed',error instanceof Error?error.name:'Unknown error');return NextResponse.json({error:'Meta account lookup failed. Check the workspace Meta connection.'},{status:502})}
}
