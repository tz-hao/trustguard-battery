import {readPlatformEvents} from '@/lib/server/platform-events';

export async function GET() {
  const {status,feed}=await readPlatformEvents('risk');
  return Response.json(feed??{code:status===403?'FORBIDDEN':'SUMMARY_UNAVAILABLE'},{status,headers:{'Cache-Control':'private, no-store'}});
}
