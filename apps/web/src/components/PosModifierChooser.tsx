"use client";
import{useState}from"react";
export type PosModifier={id:string;name:string;price_delta:number;active:boolean};
export type PosModGroup={id:string;name:string;required:boolean;min_select:number;max_select:number;modifiers:PosModifier[]};
export type ModifierMap={groups:PosModGroup[];links:{product_id:string;group_id:string}[]};
export default function PosModifierChooser({name,price,groups,onCancel,onConfirm}:{name:string;price:number;groups:PosModGroup[];onCancel:()=>void;onConfirm:(mods:PosModifier[])=>void}){
 const[ids,setIds]=useState<string[]>([]);
 const selected=groups.flatMap(g=>g.modifiers.filter(m=>m.active&&ids.includes(m.id)));
 const valid=groups.every(g=>{const n=g.modifiers.filter(m=>ids.includes(m.id)&&m.active).length;return n>=Math.max(g.min_select,g.required?1:0)&&n<=g.max_select});
 const total=price+selected.reduce((n,m)=>n+m.price_delta,0);
 return <div className="drawerBackdrop"><section role="dialog" aria-modal="true" aria-label="Выбор добавок" className="editorDrawer formGrid"><div className="panelTitle"><h2>{name}</h2><button autoFocus aria-label="Закрыть" onClick={onCancel}>×</button></div>{groups.map(g=><fieldset key={g.id}><legend>{g.name}</legend><p>{g.required?"Обязательно · ":""}Выберите {Math.max(g.min_select,g.required?1:0)}–{g.max_select}</p>{g.modifiers.filter(m=>m.active).map(m=><label key={m.id} style={{display:"flex",alignItems:"center",gap:8,padding:10}}><input type="checkbox" checked={ids.includes(m.id)} disabled={!ids.includes(m.id)&&g.modifiers.filter(x=>ids.includes(x.id)).length>=g.max_select} onChange={e=>setIds(v=>e.target.checked?[...v,m.id]:v.filter(id=>id!==m.id))}/>{m.name} <b>{m.price_delta>=0?"+":""}{m.price_delta.toLocaleString("ru-RU")} сум</b></label>)}{!g.modifiers.some(m=>m.active)&&<p>Доступных вариантов нет. Обратитесь к менеджеру.</p>}</fieldset>)}<button className="primary" disabled={!valid||total<0} onClick={()=>onConfirm(selected)}>Добавить · {total.toLocaleString("ru-RU")} сум</button></section></div>
}