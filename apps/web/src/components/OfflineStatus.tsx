"use client";
import{useEffect,useState}from"react";
import{queueSize}from"@/lib/offline";
export function OfflineStatus(){const[online,setOnline]=useState(true),[queued,setQueued]=useState(0);useEffect(()=>{const refresh=()=>{setOnline(navigator.onLine);queueSize().then(setQueued).catch(()=>undefined)};refresh();window.addEventListener("online",refresh);window.addEventListener("offline",refresh);const timer=window.setInterval(refresh,5000);return()=>{window.removeEventListener("online",refresh);window.removeEventListener("offline",refresh);window.clearInterval(timer)}},[]);if(online&&!queued)return null;return <div className={online?"connectionStatus syncing":"connectionStatus offline"} role="status">{online?`Синхронизация: ${queued}`:`Нет интернета · в очереди ${queued}`}</div>}
