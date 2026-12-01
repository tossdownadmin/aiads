import {NextRequest,NextResponse} from 'next/server';
import {paidSourceSession} from '../../../../../lib/competitors/auth';
import {beginLogin,callbackUrl,mayConnect,oauthConfigured} from '../../../../../lib/meta/connection';
export const runtime='nodejs';
export async function POST(request:NextRequest) {
  const email=(await paidSourceSession())?.user?.email;
  if(!email || !mayConnect(email)) return new Response('Workspace connection administrator required.',{status:403});
  if(!oauthConfigured()) return new Response('The Meta app login is not configured.',{status:503});
  const target=callbackUrl();
  if(request.headers.get('origin')!==target.origin) return NextResponse.redirect(new URL('/meta-connection',target),303);
  try {
    const {redirect,cookie}=await beginLogin(email);
    const result=NextResponse.redirect(redirect,303);
    result.cookies.set('meta_login',cookie,{httpOnly:true,sameSite:'lax',secure:target.protocol==='https:',path:'/api/meta/connection/callback',maxAge:600});
    return result;
  } catch {return NextResponse.redirect(new URL('/meta-connection?result=unavailable',target),303);}
}
