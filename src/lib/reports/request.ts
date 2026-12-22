import {ReportError} from "./limits";
export async function readBody(request:Request):Promise<Record<string,unknown>>{
  const body=await request.json().catch(()=>null);
  if(!body||typeof body!=="object"||Array.isArray(body))throw new ReportError("This request is not valid. Refresh and try again.");
  return body as Record<string,unknown>;
}
