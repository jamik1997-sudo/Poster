import{CafeWorkspace}from"../CafeWorkspace";
export function generateStaticParams(){return["tables","orders","kds","menu","modifiers","recipes"].map(section=>({section}))}
export default async function Page({params}:{params:Promise<{section:string}>}){const{section}=await params;return <CafeWorkspace section={section}/>}
