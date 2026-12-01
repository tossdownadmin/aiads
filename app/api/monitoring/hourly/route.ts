import {paidSourceSession} from '../../../../lib/competitors/auth';
import {latestHourly,syncHourly} from '../../../../lib/monitoring/hourly';
export const runtime='nodejs';
export const maxDuration=300;
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET() {
  if(!await paidSourceSession())return reply({error:'Sign in to read hourly monitoring.'},401);
  try{return reply({run:await latestHourly(),scheduled:!!process.env.CRON_SECRET});}
  catch{return reply({error:'The hourly results could not be loaded.'},503);}
}
export async function POST(request:Request) {
  if(!await paidSourceSession())return reply({error:'Sign in to check delivery.'},401);
  if(request.headers.get('origin')!==new URL(request.url).origin)return reply({error:'Invalid origin'},403);
  try{return reply(await syncHourly());}catch{return reply({error:'Unable to complete the hourly check.'},503);}
}
