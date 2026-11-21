import {notFound,redirect} from "next/navigation";
import {resolveManageRoute} from "@/lib/manageRoutes";

export default async function ManageCompatibilityPage({params}:{params:Promise<{segments:string[]}>}){
  const {segments}=await params;
  const route=resolveManageRoute(segments);
  if(!route)notFound();
  redirect(route.destination);
}
