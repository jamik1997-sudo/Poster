"use client";
import {clearPosSession} from "@/lib/posSession";
import Link from "next/link";
import {FormEvent,useState} from "react";
import {useRouter} from "next/navigation";
import {supabase} from "@/lib/supabase";
export default function Login(){
 const[email,setEmail]=useState(""),[password,setPassword]=useState(""),[error,setError]=useState(""),[loading,setLoading]=useState(false);
 const router=useRouter();
 async function submit(e:FormEvent){
  e.preventDefault();setLoading(true);setError("");
  try{
   const result=await supabase.auth.signInWithPassword({email:email.trim().toLowerCase(),password});
   if(result.error){
    const code=result.error.code;
    setError(code==="email_not_confirmed"?"Email пока не подтверждён. Обратитесь к администратору.":code==="invalid_credentials"?"Неверный email или пароль. Используйте email аккаунта, а не название фирмы.":code==="over_request_rate_limit"?"Слишком много попыток. Подождите немного и повторите.":"Не удалось войти. Повторите попытку позже.");
    return;
   }
   clearPosSession();router.replace("/dashboard");
  }catch{setError("Нет связи с сервером. Проверьте подключение и повторите.")}
  finally{setLoading(false)}
 }
 return <main className="loginPage"><form className="loginCard" onSubmit={submit}>
 <span className="brandMark">P</span><h1>Poster Next</h1><p>Вход в систему управления</p>
 <label>Email<input type="email" required autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)}/></label>
 <label>Пароль<input type="password" required autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label>
 {error&&<div className="loginError" role="alert">{error}</div>}
 <button className="primary" disabled={loading}>{loading?"Вход...":"Войти"}</button>
 <div className="loginSwitch"><Link href="/reset-password">Забыли пароль?</Link></div>
 <div className="loginSwitch"><Link href="/pos-login">Войти в кассу по PIN</Link></div><div className="loginSwitch">Первый запуск? <Link href="/register">Создать аккаунт владельца</Link></div>
 </form></main>
}

