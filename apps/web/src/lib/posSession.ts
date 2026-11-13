export type PosSession={token:string;organization_id:string;user_id:string;role:string;expires_at:string};
const key="poster-pos-session";
export function getPosSession(org?:string):PosSession|null{if(typeof window==="undefined")return null;try{const s=JSON.parse(localStorage.getItem(key)||"null") as PosSession|null;const expires=Date.parse(s?.expires_at||"");if(!s||typeof s.token!=="string"||!s.token.startsWith("pos_")||!s.organization_id||!Number.isFinite(expires)||expires<=Date.now())return null;return !org||s.organization_id===org?s:null}catch{return null}}
export function setPosSession(s:PosSession){localStorage.setItem(key,JSON.stringify(s))}
export function clearPosSession(){localStorage.removeItem(key)}
