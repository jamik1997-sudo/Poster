"use client";
import {FormEvent,useEffect,useState} from "react";
import {Sidebar} from "@/components/Sidebar";
import {api,getContext} from "@/lib/api";

type Register={id:string;name:string};
type Device={id:string;name:string;device_type:string;connection_type:string;active:boolean;registers:{name:string};settings:Record<string,string>};

export default function Page(){
  const[org,setOrg]=useState("");
  const[registers,setRegisters]=useState<Register[]>([]);
  const[devices,setDevices]=useState<Device[]>([]);
  const[register,setRegister]=useState("");
  const[name,setName]=useState("");
  const[type,setType]=useState("printer");
  const[connection,setConnection]=useState("system");
  const[address,setAddress]=useState("");
  const[message,setMessage]=useState("");

  async function load(o:string){
    const[r,d]=await Promise.all([api<Register[]>("/api/access/registers",o),api<Device[]>("/api/access/devices",o)]);
    setRegisters(r);setDevices(d);if(!register&&r[0])setRegister(r[0].id);
  }
  useEffect(()=>{getContext().then(c=>{setOrg(c.organization_id);load(c.organization_id)})},[]);

  async function create(e:FormEvent){
    e.preventDefault();
    await api("/api/access/devices",org,{method:"POST",body:JSON.stringify({organization_id:org,register_id:register,name,device_type:type,connection_type:connection,settings:{address}})});
    setName("");setAddress("");setMessage("Устройство сохранено");await load(org);
  }
  async function toggle(x:Device){
    await api("/api/access/devices/"+x.id,org,{method:"PATCH",body:JSON.stringify({organization_id:org,active:!x.active})});
    await load(org);
  }
  async function test(x:Device){
    setMessage("");
    try{
      if(x.device_type==="scanner"){
        setMessage("Сканер готов: установите курсор в поле штрихкода и отсканируйте товар.");
        return;
      }
      if(!("__TAURI_INTERNALS__" in window)){
        if(x.device_type==="printer"&&x.connection_type==="system"){window.print();setMessage("Открыт системный диалог печати.");return}
        throw new Error("USB/сетевые ESC/POS-команды доступны в Windows-приложении Poster POS.");
      }
      const{invoke}=await import("@tauri-apps/api/core");
      const device=x.settings.address;
      if(!device)throw new Error("Укажите путь или адрес устройства.");
      if(x.device_type==="cash_drawer")await invoke("open_drawer",{device});
      else{
        const encoder=new TextEncoder();
        const body=Array.from(encoder.encode("Poster POS\nDevice test OK\n\n\n"));
        await invoke("escpos_print",{device,data:[27,64,...body,29,86,0]});
      }
      setMessage("Команда успешно отправлена: "+x.name);
    }catch(error){setMessage(error instanceof Error?error.message:"Не удалось проверить устройство")}
  }

  return <main className="shell"><Sidebar/><section className="content posterContent">
    <header className="posterHeader"><div><h1>Устройства кассы</h1><p>Принтеры 58/80 мм, сканеры и денежные ящики</p></div></header>
    {message&&<p className="panel">{message}</p>}
    <form className="panel formRow" onSubmit={create}>
      <select required value={register} onChange={e=>setRegister(e.target.value)}>{registers.map(x=><option value={x.id} key={x.id}>{x.name}</option>)}</select>
      <input required placeholder="Название устройства" value={name} onChange={e=>setName(e.target.value)}/>
      <select value={type} onChange={e=>setType(e.target.value)}><option value="printer">Принтер</option><option value="scanner">Сканер</option><option value="cash_drawer">Денежный ящик</option></select>
      <select value={connection} onChange={e=>setConnection(e.target.value)}><option value="system">Системная печать</option><option value="usb">USB</option><option value="network">Сеть</option><option value="bluetooth">Bluetooth</option></select>
      <input placeholder="Например COM3, LPT1 или путь к устройству" value={address} onChange={e=>setAddress(e.target.value)}/>
      <button className="primary">Подключить</button>
    </form>
    <article className="posterPanel tablePanel"><table><thead><tr><th>Устройство</th><th>Касса</th><th>Тип</th><th>Подключение</th><th>Адрес</th><th>Проверка</th><th>Статус</th></tr></thead><tbody>
      {devices.map(x=><tr key={x.id}><td><b>{x.name}</b></td><td>{x.registers.name}</td><td>{x.device_type}</td><td>{x.connection_type}</td><td>{x.settings.address||"—"}</td><td><button type="button" disabled={!x.active} onClick={()=>test(x)}>Тест</button></td><td><button type="button" onClick={()=>toggle(x)}>{x.active?"Активно":"Отключено"}</button></td></tr>)}
    </tbody></table></article>
  </section></main>
}
