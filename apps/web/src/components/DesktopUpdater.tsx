"use client";
import{useEffect}from"react";
export function DesktopUpdater(){useEffect(()=>{if(!("__TAURI_INTERNALS__" in window))return;let cancelled=false;(async()=>{try{const[{check},{relaunch}]=await Promise.all([import("@tauri-apps/plugin-updater"),import("@tauri-apps/plugin-process")]);const update=await check();if(!cancelled&&update){await update.downloadAndInstall();await relaunch()}}catch(error){console.info("Desktop update is not configured or unavailable",error)}})();return()=>{cancelled=true}},[]);return null}
