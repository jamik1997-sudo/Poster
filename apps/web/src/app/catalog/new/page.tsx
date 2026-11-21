"use client";
import {FormEvent,useEffect,useMemo,useState} from "react";
import {useRouter} from "next/navigation";
import {Sidebar} from "@/components/Sidebar";
import ProductPhotoEditor from "@/components/ProductPhotoEditor";
import {api,apiUpload,getContext} from "@/lib/api";

type Category={id:string;name:string;category_type?:string};
type Workshop={id:string;name:string};
type Product={id:string};
type DraftVariant={key:number;name:string;barcode:string;cost:string;markup:string;price:string};
const blankVariant=(key:number):DraftVariant=>({key,name:"",barcode:"",cost:"0",markup:"0",price:"0"});
const number=(value:string)=>Math.max(0,Math.round(Number(value)||0));
const priceFrom=(cost:string,markup:string)=>String(Math.round(number(cost)*(1+(Number(markup)||0)/100)));
const markupFrom=(cost:string,price:string)=>number(cost)>0?String(Math.round(((number(price)/number(cost))-1)*10000)/100):"0";

export default function NewProductPage(){
 const router=useRouter();
 const[org,setOrg]=useState(""),[categories,setCategories]=useState<Category[]>([]),[workshops,setWorkshops]=useState<Workshop[]>([]);
 const[name,setName]=useState(""),[category,setCategory]=useState(""),[workshop,setWorkshop]=useState(""),[unit,setUnit]=useState("pcs"),[barcode,setBarcode]=useState("");
 const[weighted,setWeighted]=useState(false),[excluded,setExcluded]=useState(false),[taxName,setTaxName]=useState("НДС"),[taxRate,setTaxRate]=useState("0");
 const[cost,setCost]=useState("0"),[markup,setMarkup]=useState("0"),[price,setPrice]=useState("0"),[withVariants,setWithVariants]=useState(false),[variants,setVariants]=useState<DraftVariant[]>([blankVariant(1)]);
 const[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[categoryName,setCategoryName]=useState("");
 const[cover,setCover]=useState<File|null>(null);
 async function load(organizationId:string){const[c,w]=await Promise.all([api<Category[]>("/api/categories",organizationId),api<Workshop[]>("/api/menu/workshops",organizationId)]);setCategories(c);setWorkshops(w)}
 useEffect(()=>{getContext().then(context=>{setOrg(context.organization_id);return load(context.organization_id)}).catch(()=>setMessage("Требуется вход"))},[]);
 const valid=useMemo(()=>{const variantNames=variants.map(v=>v.name.trim().toLocaleLowerCase("ru-RU"));return !!name.trim()&&(!withVariants||variants.length>0&&variants.every(v=>v.name.trim()&&number(v.price)>=0&&number(v.cost)>=0)&&new Set(variantNames).size===variantNames.length)},[name,withVariants,variants]);
 function patchVariant(key:number,changes:Partial<DraftVariant>){setVariants(rows=>rows.map(row=>row.key===key?{...row,...changes}:row))}
 function changeVariantCost(row:DraftVariant,value:string){patchVariant(row.key,{cost:value,price:priceFrom(value,row.markup)})}
 function changeVariantMarkup(row:DraftVariant,value:string){patchVariant(row.key,{markup:value,price:priceFrom(row.cost,value)})}
 function changeVariantPrice(row:DraftVariant,value:string){patchVariant(row.key,{price:value,markup:markupFrom(row.cost,value)})}
 function reset(){setName("");setCategory("");setWorkshop("");setUnit("pcs");setBarcode("");setWeighted(false);setExcluded(false);setTaxName("НДС");setTaxRate("0");setCost("0");setMarkup("0");setPrice("0");setWithVariants(false);setVariants([blankVariant(Date.now())]);setCover(null)}
 async function createCategory(){if(!categoryName.trim()||!org)return;try{const created=await api<Category>("/api/categories",org,{method:"POST",body:JSON.stringify({organization_id:org,name:categoryName.trim(),category_type:"product"})});setCategoryName("");await load(org);setCategory(created.id)}catch(error){setMessage(error instanceof Error?error.message:"Не удалось создать категорию")}}
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();if(busy||!valid||!org)return;
  const submitter=(event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement|null;
  const createAnother=submitter?.value==="another";
  setBusy(true);setMessage("");
  try{
   const shared={organization_id:org,unit,category_id:category||null,product_type:"product",workshop_id:workshop||null,is_weighted:weighted,exclude_discounts:excluded,tax_rate:Number(taxRate)||0,tax_name:taxName.trim()||"НДС"};
   const created=await api<{product:Product;variants:Product[]}>("/api/products/bundle",org,{method:"POST",body:JSON.stringify({organization_id:org,product:{...shared,name:name.trim(),barcode:withVariants?null:barcode.trim()||null,cost:withVariants?0:number(cost),price:withVariants?0:number(price)},variants:withVariants?variants.map(variant=>({name:variant.name.trim(),barcode:variant.barcode.trim()||null,cost:number(variant.cost),price:number(variant.price)})):[]})});
   if(cover)await apiUpload("/api/products/"+created.product.id+"/photo",org,cover);
   setMessage(withVariants?`Товар и ${variants.length} модификаций сохранены`:"Товар сохранён");
   if(createAnother)reset();else router.push("/catalog");
  }catch(error){setMessage(error instanceof Error?error.message:"Не удалось сохранить товар")}finally{setBusy(false)}
 }
 return <main className="shell"><Sidebar/><section className="content posterContent"><header className="posterHeader"><div><p className="manageBreadcrumb">Меню / Товары</p><h1>Новый товар</h1><p>Основные данные, стоимость и модификации в одной форме</p></div></header>{message&&<div className="toast" role="status">{message}</div>}<form className="productEditorPage" onSubmit={submit}>
  <section className="productFormSection"><h2>Основные данные</h2><div className="productFormGrid"><label>Название товара<input autoFocus required maxLength={200} value={name} onChange={e=>setName(e.target.value)}/></label><label>Категория<select value={category} onChange={e=>setCategory(e.target.value)}><option value="">Без категории</option>{categories.filter(c=>(c.category_type||"product")==="product").map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select></label><label>Цех приготовления<select value={workshop} onChange={e=>setWorkshop(e.target.value)}><option value="">Без цеха</option>{workshops.map(w=><option value={w.id} key={w.id}>{w.name}</option>)}</select></label><label>Единица измерения<select value={unit} onChange={e=>setUnit(e.target.value)}><option value="pcs">шт</option><option value="kg">кг</option><option value="g">г</option><option value="l">л</option><option value="ml">мл</option></select></label></div><div className="inlineCreate"><input aria-label="Название новой категории" placeholder="Новая категория" value={categoryName} onChange={e=>setCategoryName(e.target.value)}/><button type="button" disabled={!categoryName.trim()} onClick={createCategory}>Создать категорию</button></div><div className="productCover"><ProductPhotoEditor org={org} onFile={setCover}/></div><div className="productChecks"><label title="Позволяет продавать дробное количество товара"><input type="checkbox" checked={weighted} onChange={e=>setWeighted(e.target.checked)}/> Весовой товар <span className="fieldHelp">?</span></label><label title="Скидки и акции не будут применяться к товару"><input type="checkbox" checked={excluded} onChange={e=>setExcluded(e.target.checked)}/> Не участвует в скидках <span className="fieldHelp">?</span></label></div></section>
  <section className="productFormSection"><h2>Продажа</h2><div className="variantMode" role="radiogroup" aria-label="Тип товара"><label><input type="radio" checked={!withVariants} onChange={()=>setWithVariants(false)}/> Без модификаций</label><label><input type="radio" checked={withVariants} onChange={()=>setWithVariants(true)}/> С модификациями</label></div>
  {!withVariants?<><div className="productPriceGrid"><label>Штрихкод<input value={barcode} onChange={e=>setBarcode(e.target.value)}/></label><label>Себестоимость без НДС<input type="number" min="0" value={cost} onChange={e=>{setCost(e.target.value);setPrice(priceFrom(e.target.value,markup))}}/></label><label>Наценка, %<input type="number" value={markup} onChange={e=>{setMarkup(e.target.value);setPrice(priceFrom(cost,e.target.value))}}/></label><label>Итого<input type="number" min="0" required value={price} onChange={e=>{setPrice(e.target.value);setMarkup(markupFrom(cost,e.target.value))}}/></label></div></>:<div className="variantDrafts"><div className="variantDraftHead"><span>Название</span><span>Штрихкод</span><span>Себестоимость</span><span>Наценка, %</span><span>Цена</span><span/></div>{variants.map((variant,index)=><div className="variantDraftRow" key={variant.key}><input aria-label={`Название модификации ${index+1}`} required placeholder="Например, 0,5 л" value={variant.name} onChange={e=>patchVariant(variant.key,{name:e.target.value})}/><input aria-label={`Штрихкод модификации ${index+1}`} value={variant.barcode} onChange={e=>patchVariant(variant.key,{barcode:e.target.value})}/><input aria-label={`Себестоимость модификации ${index+1}`} type="number" min="0" value={variant.cost} onChange={e=>changeVariantCost(variant,e.target.value)}/><input aria-label={`Наценка модификации ${index+1}`} type="number" value={variant.markup} onChange={e=>changeVariantMarkup(variant,e.target.value)}/><input aria-label={`Цена модификации ${index+1}`} type="number" min="0" required value={variant.price} onChange={e=>changeVariantPrice(variant,e.target.value)}/><button type="button" aria-label={`Удалить модификацию ${index+1}`} disabled={variants.length===1} onClick={()=>setVariants(rows=>rows.filter(row=>row.key!==variant.key))}>×</button></div>)}<button className="addVariantButton" type="button" onClick={()=>setVariants(rows=>[...rows,blankVariant(Date.now())])}>+ Добавить модификацию</button></div>}</section>
  <section className="productFormSection"><h2>Налог</h2><div className="productFormGrid"><label>Название налога<input maxLength={40} value={taxName} onChange={e=>setTaxName(e.target.value)}/></label><label>Ставка, %<input type="number" min="0" max="100" step="0.01" value={taxRate} onChange={e=>setTaxRate(e.target.value)}/></label></div></section>
  <div className="productFormActions"><button type="button" onClick={()=>router.push("/catalog")}>Отмена</button><button type="submit" name="afterSave" value="another" disabled={busy||!valid}>{busy?"Сохранение…":"Сохранить и создать ещё"}</button><button className="primary" type="submit" name="afterSave" value="close" disabled={busy||!valid}>{busy?"Сохранение…":"Сохранить"}</button></div>
 </form></section></main>
}
