import {getPosSession} from "./posSession";
import {supabase} from "./supabase";
const base=process.env.NEXT_PUBLIC_API_URL||"http://localhost:8000";
export async function api<T>(path:string,organizationId:string,init?:RequestInit):Promise<T>{
 const pin=getPosSession(organizationId);
 const token=pin?.token||(await supabase.auth.getSession()).data.session?.access_token;
 if(!token) throw new Error("AUTH_REQUIRED");
 const url=new URL(base+path);
 url.searchParams.set("organization_id",organizationId);
 const headers=new Headers(init?.headers);
 headers.set("Authorization","Bearer "+token);
 if(!(init?.body instanceof FormData))headers.set("Content-Type","application/json");
 const res=await fetch(url,{...init,headers});
 if(!res.ok) throw new Error((await res.json().catch(()=>null))?.detail||"API_ERROR");
 return res.json();
}
export async function apiBlob(path:string,organizationId:string):Promise<{blob:Blob;filename:string}>{
 const pin=getPosSession(organizationId);
 const token=pin?.token||(await supabase.auth.getSession()).data.session?.access_token;
 if(!token) throw new Error("AUTH_REQUIRED");
 const url=new URL(base+path);
 url.searchParams.set("organization_id",organizationId);
 const res=await fetch(url,{headers:{Authorization:"Bearer "+token}});
 if(!res.ok) throw new Error((await res.json().catch(()=>null))?.detail||"API_ERROR");
 const disposition=res.headers.get("Content-Disposition")||"";
 const filename=disposition.match(/filename="?([^";]+)"?/i)?.[1]||"poster-backup.zip";
 return {blob:await res.blob(),filename};
}
export async function apiUpload<T>(path:string,organizationId:string,file:File):Promise<T>{
 const pin=getPosSession(organizationId);
 const token=pin?.token||(await supabase.auth.getSession()).data.session?.access_token;
 if(!token) throw new Error("AUTH_REQUIRED");
 const url=new URL(base+path);url.searchParams.set("organization_id",organizationId);
 const body=new FormData();body.set("file",file);
 const res=await fetch(url,{method:"POST",headers:{Authorization:"Bearer "+token},body});
 if(!res.ok) throw new Error((await res.json().catch(()=>null))?.detail||"API_ERROR");
 return res.json();
}
export async function getContext(){
 const pin=getPosSession();
 if(pin)return api<{user_id:string;organization_id:string;role:string}>("/api/me",pin.organization_id);
 const preferred=typeof window!=="undefined"?localStorage.getItem("poster-selected-org"):null;
 if(preferred){try{return await api<{user_id:string;organization_id:string;role:string}>("/api/me",preferred)}catch{localStorage.removeItem("poster-selected-org")}}

 const {data,error}=await supabase.rpc("my_context");
 if(error) throw error;
 const row=data?.[0];
 if(!row) throw new Error("NO_ORGANIZATION");
 return row as {user_id:string;organization_id:string;role:string};
}

