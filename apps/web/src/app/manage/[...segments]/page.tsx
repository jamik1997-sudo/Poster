import {notFound,redirect} from "next/navigation";
import {manageRoutes,resolveManageRoute} from "@/lib/manageRoutes";

// Native bundles can only serve paths rendered at build time; date-based
// legacy aliases remain dynamic on the web and are not used by native navigation.
export function generateStaticParams(){
  return [...new Set(manageRoutes.map(route=>route.posterPath))]
    .filter(path=>!path.split("/").some(segment=>segment.startsWith(":")))
    .map(path=>({segments:path.split("/")}));
}

export default async function ManageCompatibilityPage({params}:{params:Promise<{segments:string[]}>}){
  const {segments}=await params;
  const route=resolveManageRoute(segments);
  if(!route)notFound();
  redirect(route.destination);
}
