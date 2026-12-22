import {withStaff} from "@/lib/auth/staff";
import {prisma} from "@/lib/prisma";
import {toCsv} from "@/lib/reports/csv";
import {exportRows} from "@/lib/reports/exports";
import {reportFailure} from "@/lib/reports/response";
import {reportScope} from "@/lib/reports/scope";
async function get(request:Request):Promise<Response>{
  try{
    const scope=await reportScope(request),type=scope.query.get("type")??"",rows=await exportRows(prisma,type,scope);
    const name=`playflow-${type}-${scope.from}${scope.through===scope.from?"":`-to-${scope.through}`}${scope.mode==="sandbox"?"-sandbox":""}.csv`;
    return new Response(toCsv(rows),{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":`attachment; filename="${name}"`}});
  }catch(error){return reportFailure(error);}
}
export const GET = withStaff("reports.export",get);
