import{CafeWorkspace}from"../CafeWorkspace";export default async function Page({params}:{params:Promise<{section:string}>}){const{section}=await params;return <CafeWorkspace section={section}/>}
