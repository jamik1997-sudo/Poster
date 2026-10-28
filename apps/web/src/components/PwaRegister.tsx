"use client";
import {useEffect} from "react";
export function PwaRegister(){
 useEffect(()=>{
  if(!("serviceWorker" in navigator))return;
  let disposed=false;
  const update=()=>{navigator.serviceWorker.getRegistration().then(r=>r?.update()).catch(()=>undefined)};
  navigator.serviceWorker.register("/sw.js?v=3",{updateViaCache:"none"}).then(registration=>{
   if(!disposed)registration.update().catch(()=>undefined);
  }).catch(()=>undefined);
  window.addEventListener("online",update);
  const visible=()=>{if(document.visibilityState==="visible")update()};
  document.addEventListener("visibilitychange",visible);
  return()=>{disposed=true;window.removeEventListener("online",update);document.removeEventListener("visibilitychange",visible)};
 },[]);
 return null;
}
