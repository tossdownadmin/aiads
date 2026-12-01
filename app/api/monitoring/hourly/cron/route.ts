import {timingSafeEqual} from 'node:crypto';
import {syncHourly} from '../../../../../lib/monitoring/hourly';
export const runtime='nodejs';
export const maxDuration=300;
export async function GET(request:Request) {
  const secret=process.env.CRON_SECRET, given=Buffer.from(request.headers.get('authorization')||''), expected=Buffer.from('Bearer '+secret);
  if(!secret||given.length!==expected.length||!timingSafeEqual(given,expected))return Response.json({error:'Unauthorized'},{status:401});
  try {const {status,run}=await syncHourly('scheduled');return Response.json({status,checked:run?.rows.length,completedAt:run?.completedAt},{headers:{'Cache-Control':'no-store'}});}
  catch{return Response.json({error:'Unable to save this hourly check.'},{status:503});}
}
