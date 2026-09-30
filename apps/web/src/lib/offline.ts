export type Queued={id:string;path:string;organizationId:string;init:RequestInit;createdAt:number};
const KEY="poster_offline_queue";
export function enqueue(path:string,organizationId:string,init:RequestInit){const q:Queued[]=JSON.parse(localStorage.getItem(KEY)||"[]");const id=crypto.randomUUID();q.push({id,path,organizationId,init:{...init,headers:{...(init.headers||{}),"Idempotency-Key":id}},createdAt:Date.now()});localStorage.setItem(KEY,JSON.stringify(q));return id}
export function queueSize(){return JSON.parse(localStorage.getItem(KEY)||"[]").length as number}
export async function flushQueue(sender:(x:Queued)=>Promise<unknown>){const q:Queued[]=JSON.parse(localStorage.getItem(KEY)||"[]");const left:Queued[]=[];for(const x of q){try{await sender(x)}catch{left.push(x)}}localStorage.setItem(KEY,JSON.stringify(left));return left.length}
