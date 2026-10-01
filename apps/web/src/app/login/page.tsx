"use client";
import Link from "next/link";
import {FormEvent,useState} from "react";
import {useRouter} from "next/navigation";
import {supabase} from "@/lib/supabase";

export default function Login(){
 const [email,setEmail]=useState("");
 const [password,setPassword]=useState("");
 const [error,setError]=useState("");
 const [loading,setLoading]=useState(false);
 const router=useRouter();
 async function submit(e:FormEvent){
  e.preventDefault(); setLoading(true); setError("");
  const result=await supabase.auth.signInWithPassword({email,password});
  setLoading(false);
  if(result.error){setError("Неверный логин или пароль");return}
  router.replace("/dashboard");
 }
 return <main className="loginPage"><form className="loginCard" onSubmit={submit}>
  <span className="brandMark">P</span><h1>Poster Next</h1><p>Вход в систему управления</p>
  <label>Email<input type="email" required value={email} onChange={e=>setEmail(e.target.value)}/></label>
  <label>Пароль<input type="password" required value={password} onChange={e=>setPassword(e.target.value)}/></label>
  {error&&<div className="loginError">{error}</div>}
  <button className="primary" disabled={loading}>{loading?"Вход...":"Войти"}</button>
  <div className="loginSwitch"><Link href="/reset-password">Забыли пароль?</Link></div>
  <div className="loginSwitch">Первый запуск? <Link href="/register">Создать аккаунт владельца</Link></div>
 </form></main>
}
