import {NextRequest,NextResponse} from 'next/server';
import {paidSourceSession} from '../../../../../lib/competitors/auth';
import {callbackUrl,finishLogin,mayConnect,oauthConfigured} from '../../../../../lib/meta/connection';
export const runtime='nodejs';
export async function GET(request:NextRequest) {
  if(!oauthConfigured()) return new Response('Meta app login is unavailable.',{status:503});
  const destination=new URL('/meta-connection',callbackUrl()),params=request.nextUrl.searchParams;
  const email=(await paidSourceSession())?.user?.email;
  try {
    if(!email || !mayConnect(email)) throw Error('Authorization required');
    await finishLogin(email,request.cookies.get('meta_login')?.value||'',params.get('state')||'',params.get('code')||'');
    destination.searchParams.set('result','connected');
  } catch {destination.searchParams.set('result','incomplete');}
  const response=NextResponse.redirect(destination,303);
  response.cookies.set('meta_login','',{path:'/api/meta/connection/callback',maxAge:0});
  response.headers.set('Referrer-Policy','no-referrer');
  response.headers.set('Cache-Control','no-store');
  return response;
}
