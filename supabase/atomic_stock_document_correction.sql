alter table public.stock_docs add column if not exists replaces_document_id uuid references public.stock_docs(id) on delete set null;
create unique index if not exists stock_doc_replacement_unique on public.stock_docs(replaces_document_id) where replaces_document_id is not null;
create or replace function public.replace_stock_document(p_org uuid,p_document uuid,p_warehouse uuid,p_destination uuid,p_supplier uuid,p_note text,p_items jsonb,p_actor uuid)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare d stock_docs%rowtype; replacement uuid;
begin
 select * into d from stock_docs where id=p_document and organization_id=p_org for update;
 if not found then raise exception 'Документ не найден';end if;
 select id into replacement from stock_docs where replaces_document_id=d.id and organization_id=p_org;
 if found then return jsonb_build_object('id',replacement,'status','posted');end if;
 perform public.cancel_stock_document(p_org,d.id,p_actor,'Исправление документа');
 if d.doc_type='receipt' then replacement:=public.post_stock_receipt_atomic(p_org,p_warehouse,p_supplier,p_note,p_items,p_actor);
 elsif d.doc_type in('transfer','writeoff') then replacement:=public.post_stock_operation_atomic(p_org,d.doc_type,p_warehouse,p_destination,p_note,p_items,p_actor);
 else raise exception 'Неверный вид документа';end if;
 update stock_docs set replaces_document_id=d.id where id=replacement;
 return jsonb_build_object('id',replacement,'status','posted');
end $$;
revoke all on function public.replace_stock_document(uuid,uuid,uuid,uuid,uuid,text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.replace_stock_document(uuid,uuid,uuid,uuid,uuid,text,jsonb,uuid) to service_role;
