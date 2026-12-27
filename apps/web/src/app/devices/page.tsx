"use client";
import {FormEvent,useEffect,useState} from "react";
import {createPortal} from "react-dom";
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
  const[testReceipt,setTestReceipt]=useState<Device|null>(null);
  const[testWidth,setTestWidth]=useState(80);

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
      if(x.device_type==="printer"){
        const isWindows=/Windows/i.test(navigator.userAgent);
        if(x.connection_type==="system"||(x.connection_type==="usb"&&isWindows)){
          // A USB Xprinter installed as a Windows printer uses the system driver.
          // Do not open its display name as a raw filesystem/COM path.
          setTestReceipt(x);return;
        }
        if(x.connection_type==="usb")throw new Error("Прямое USB-подключение не поддерживается на этой платформе. Для Windows установите драйвер Xprinter и выберите системную печать.");
        throw new Error("Прямое подключение к сетевому/Bluetooth-принтеру пока не реализовано. Используйте системную печать через установленный драйвер, если он доступен.");
      }
      if(!("__TAURI_INTERNALS__" in window)){
        throw new Error("Команда устройства доступна только в приложении Poster POS.");
      }
      const{invoke}=await import("@tauri-apps/api/core");
      const device=x.settings.address;
      if(!device)throw new Error("Укажите путь или адрес устройства.");
      if(x.device_type==="cash_drawer")await invoke("open_drawer",{device});

      setMessage("Команда успешно отправлена: "+x.name);
    }catch(error){setMessage(error instanceof Error?error.message:"Не удалось проверить устройство")}
  }

  return <main className="shell"><Sidebar/><section className="content posterContent">
    <header className="posterHeader"><div><h1>Устройства кассы</h1><p>Принтеры 58/80 мм, сканеры и денежные ящики</p></div></header>
    {message&&<p className="panel">{message}</p>}
    <p className="panel">USB-принтер Xprinter в Windows: установите драйвер, выберите «Системная печать» или «USB», затем выберите принтер в диалоге печати. Адрес COM/LPT для системной печати не нужен. Прямой USB в Android не поддерживается.</p>
    {testReceipt&&createPortal(<div className="receipt-print-root">
      <div className="receipt-preview-actions">
        <label>Ширина бумаги <select value={testWidth} onChange={e=>setTestWidth(Number(e.target.value))}><option value={58}>58 мм</option><option value={80}>80 мм</option></select></label>
        <button type="button" onClick={()=>window.print()}>Выбрать принтер и печатать</button>
        <button type="button" onClick={()=>setTestReceipt(null)}>Закрыть</button>
        <span>Выберите установленный Xprinter в системном диалоге и проверьте бумажный чек.</span>
      </div>
      <article className="receipt-paper" style={{width:testWidth+"mm"}}>
        <h2>Poster POS</h2><h3>Тестовый чек</h3><p>Устройство: {testReceipt.name}</p><hr/><p>Проверка текста: АБВ 123 / Ў Қ Ғ Ҳ</p><p>Ширина бумаги: {testWidth} мм</p><hr/><p>Не является продажей или фискальным чеком.</p>
      </article>
    </div>,document.body)}
    <form className="panel formRow" onSubmit={create}>
      <select required value={register} onChange={e=>setRegister(e.target.value)}>{registers.map(x=><option value={x.id} key={x.id}>{x.name}</option>)}</select>
      <input required placeholder="Название устройства" value={name} onChange={e=>setName(e.target.value)}/>
      <select value={type} onChange={e=>setType(e.target.value)}><option value="printer">Принтер</option><option value="scanner">Сканер</option><option value="cash_drawer">Денежный ящик</option></select>
      <select value={connection} onChange={e=>setConnection(e.target.value)}><option value="system">Системная печать</option><option value="usb">USB</option><option value="network">Сеть</option><option value="bluetooth">Bluetooth</option></select>
      <input placeholder={type==="printer"&&(connection==="system"||connection==="usb")?"Не требуется для печати через драйвер":"Например COM3, LPT1 или путь к устройству"} value={address} onChange={e=>setAddress(e.target.value)}/>
      <button className="primary">Подключить</button>
    </form>
    <article className="posterPanel tablePanel"><table><thead><tr><th>Устройство</th><th>Касса</th><th>Тип</th><th>Подключение</th><th>Адрес</th><th>Проверка</th><th>Статус</th></tr></thead><tbody>
      {devices.map(x=><tr key={x.id}><td><b>{x.name}</b></td><td>{x.registers.name}</td><td>{x.device_type}</td><td>{x.connection_type}</td><td>{x.settings.address||"—"}</td><td><button type="button" disabled={!x.active} onClick={()=>test(x)}>Тест</button></td><td><button type="button" onClick={()=>toggle(x)}>{x.active?"Активно":"Отключено"}</button></td></tr>)}
    </tbody></table></article>
  </section></main>
}
