"use client";
import Link from "next/link";
import {FormEvent,useState} from "react";
import {useRouter} from "next/navigation";
import {supabase} from "@/lib/supabase";

const apiUrl=process.env.NEXT_PUBLIC_API_URL||"http://localhost:8000";

export default function Register(){
 const [email,setEmail]=useState("");
 const [password,setPassword]=useState("");
 const [confirm,setConfirm]=useState("");
 const [business,setBusiness]=useState("Poster POS");
 const [location,setLocation]=useState("Главная точка");
 const [error,setError]=useState("");
 const [loading,setLoading]=useState(false);
 const router=useRouter();

 async function submit(e:FormEvent){
  e.preventDefault(); setError("");
  if(password.length<8){setError("Пароль должен содержать минимум 8 символов");return}
  if(password!==confirm){setError("Пароли не совпадают");return}
  setLoading(true);
  try{
   const res=await fetch(apiUrl+"/api/bootstrap/first-admin",{
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({email,password,name:business,location_name:location})
   });
   if(!res.ok){
    const body=await res.json().catch(()=>null);
    throw new Error(body?.detail||"Не удалось создать главного администратора");
   }
   const signed=await supabase.auth.signInWithPassword({email,password});
   if(signed.error) throw new Error("Администратор создан. Выполните вход");
   }
   router.replace("/dashboard"); router.refresh();
  }catch(err){setError(err instanceof Error?err.message:"Ошибка регистрации")}
  finally{setLoading(false)}
 }
 return <main className="loginPage"><form className="loginCard" onSubmit={submit}>
  <span className="brandMark">P</span>
  <h1>Создать Poster POS</h1>
  <p>Первоначальная регистрация главного администратора</p>
  <label>Email<input type="email" required autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)}/></label>
  <label>Пароль<input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={e=>setPassword(e.target.value)}/></label>
  <label>Повторите пароль<input type="password" required minLength={8} autoComplete="new-password" value={confirm} onChange={e=>setConfirm(e.target.value)}/></label>
  <label>Название бизнеса<input required value={business} onChange={e=>setBusiness(e.target.value)}/></label>
  <label>Главная точка<input required value={location} onChange={e=>setLocation(e.target.value)}/></label>
  {error&&<div className="loginError">{error}</div>}
  <button className="primary" disabled={loading}>{loading?"Создание...":"Создать главного администратора"}</button>
  <div className="loginSwitch">Уже есть аккаунт? <Link href="/login">Войти</Link></div>
 </form></main>
}
