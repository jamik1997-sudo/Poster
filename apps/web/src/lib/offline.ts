export type Queued={id:string;path:string;organizationId:string;actorId?:string;init:RequestInit;createdAt:number;attempts:number;lastError?:string};
const DB="poster-pos",STORE="outbox",CACHE_STORE="cache";
function isDesktop(){return typeof window!=="undefined"&&"__TAURI_INTERNALS__" in window}
async function desktopDb(){const{default:Database}=await import("@tauri-apps/plugin-sql");return Database.load("sqlite:poster.db")}
function browserDb():Promise<IDBDatabase>{return new Promise((resolve,reject)=>{const r=indexedDB.open(DB,2);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains(STORE))r.result.createObjectStore(STORE,{keyPath:"id"});if(!r.result.objectStoreNames.contains(CACHE_STORE))r.result.createObjectStore(CACHE_STORE,{keyPath:"key"})};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
async function all():Promise<Queued[]>{if(isDesktop()){const d=await desktopDb();const rows=await d.select<{id:string;path:string;organization_id:string;payload:string;created_at:number;attempts:number;last_error?:string}[]>("select * from outbox order by created_at");return rows.map(x=>{const {__poster_actor_id,...init}=JSON.parse(x.payload);return {id:x.id,path:x.path,organizationId:x.organization_id,init,actorId:__poster_actor_id,createdAt:x.created_at,attempts:x.attempts,lastError:x.last_error}})}const d=await browserDb();return new Promise((resolve,reject)=>{const r=d.transaction(STORE,"readonly").objectStore(STORE).getAll();r.onsuccess=()=>resolve((r.result as Queued[]).sort((a,b)=>a.createdAt-b.createdAt));r.onerror=()=>reject(r.error)})}
async function put(item:Queued){if(isDesktop()){const d=await desktopDb();await d.execute("insert into outbox(id,path,organization_id,payload,created_at,attempts,last_error) values($1,$2,$3,$4,$5,$6,$7) on conflict(id) do update set payload=excluded.payload,attempts=excluded.attempts,last_error=excluded.last_error",[item.id,item.path,item.organizationId,JSON.stringify({...item.init,__poster_actor_id:item.actorId}),item.createdAt,item.attempts,item.lastError||null]);return}const d=await browserDb();await new Promise<void>((resolve,reject)=>{const tx=d.transaction(STORE,"readwrite");tx.objectStore(STORE).put(item);tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})}
async function remove(id:string){if(isDesktop()){const d=await desktopDb();await d.execute("delete from outbox where id=$1",[id]);return}const d=await browserDb();await new Promise<void>((resolve,reject)=>{const tx=d.transaction(STORE,"readwrite");tx.objectStore(STORE).delete(id);tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})}
// Keep legacy UUID keys already in storage intact; the backend reserves the v2
// namespace for the transactional implementation.
export async function enqueue(path:string,organizationId:string,init:RequestInit,actorId:string){
 const id="posv2_"+crypto.randomUUID();
 const item:Queued={id,path,organizationId,actorId,init:{...init,headers:{...(init.headers||{}),"Idempotency-Key":id}},createdAt:Date.now(),attempts:0};
 await put(item);
 return id;
}
let localWrite:Promise<unknown>=Promise.resolve();
export async function withOutboxLock<T>(work:()=>Promise<T>):Promise<T>{
 if(typeof navigator!=="undefined"&&navigator.locks)return await navigator.locks.request("poster-sale-outbox",()=>work());
 const next=localWrite.then(work,work);
 localWrite=next.catch(()=>{});
 return next;
}
export async function queueSize(org?:string){return (await all()).filter(x=>!org||x.organizationId===org).length}
export async function queueStatus(){return (await all()).map(x=>({id:x.id,path:x.path,createdAt:x.createdAt,attempts:x.attempts,lastError:x.lastError||""}))}
export async function flushQueue<T>(sender:(x:Queued)=>Promise<T>,org:string,actorId:string){
 return withOutboxLock(async()=>{
  const results=new Map<string,T>();let error="";
  for(const x of (await all()).filter(x=>x.organizationId===org)){
   if(x.actorId&&x.actorId!==actorId){error="Синхронизируйте чек под сотрудником, который его оформил";break;}
   try{const response=await sender(x);await remove(x.id);results.set(x.id,response);}
   catch(e){
    x.attempts++;x.lastError=e instanceof Error?e.message:"Ошибка синхронизации";
    error=x.lastError;await put(x);break;
   }
  }
  return {pending:await queueSize(org),results,error};
 });
}
export async function cacheSet<T>(key:string,value:T){const payload=JSON.stringify(value),updatedAt=Date.now();if(isDesktop()){const d=await desktopDb();await d.execute("insert into app_settings(key,value) values($1,$2) on conflict(key) do update set value=excluded.value",["cache:"+key,JSON.stringify({payload,updatedAt})]);return}const d=await browserDb();await new Promise<void>((resolve,reject)=>{const r=d.transaction(CACHE_STORE,"readwrite").objectStore(CACHE_STORE).put({key,payload,updatedAt});r.onsuccess=()=>resolve();r.onerror=()=>reject(r.error)})}
export async function cacheGet<T>(key:string,maxAgeMs=7*24*60*60*1000):Promise<T|null>{let row:{payload:string;updatedAt:number}|undefined;if(isDesktop()){const d=await desktopDb();const rows=await d.select<{value:string}[]>("select value from app_settings where key=$1",["cache:"+key]);if(rows[0])row=JSON.parse(rows[0].value)}else{const d=await browserDb();row=await new Promise((resolve,reject)=>{const r=d.transaction(CACHE_STORE,"readonly").objectStore(CACHE_STORE).get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}if(!row||Date.now()-row.updatedAt>maxAgeMs)return null;try{return JSON.parse(row.payload) as T}catch{return null}}

