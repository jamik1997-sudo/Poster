"""Private product images; persist storage keys, never expiring signed URLs."""
import io
import logging
import warnings
from uuid import uuid4
from PIL import Image, ImageOps, UnidentifiedImageError
from fastapi import HTTPException

BUCKET="poster-product-photos"
PREFIX="storage-photo:"
MAX_BYTES=5*1024*1024
MAX_PIXELS=20_000_000

def normalize_photo(data:bytes) -> bytes:
    if not data or len(data)>MAX_BYTES:
        raise HTTPException(400,"Выберите фото JPG, PNG или WebP размером до 5 МБ")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error",Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as source:
                if source.format not in ("JPEG","PNG","WEBP") or source.width*source.height>MAX_PIXELS:
                    raise ValueError("Unsupported photo")
                source.load()
                image=ImageOps.exif_transpose(source)
                image.thumbnail((1200,1200))
                rgba=image.convert("RGBA")
                canvas=Image.new("RGB",image.size,"white")
                canvas.paste(rgba,mask=rgba.getchannel("A"))
                output=io.BytesIO()
                canvas.save(output,"JPEG",quality=85,optimize=True)
                return output.getvalue()
    except (UnidentifiedImageError,OSError,ValueError,Image.DecompressionBombError,Image.DecompressionBombWarning) as exc:
        raise HTTPException(400,"Не удалось прочитать фото. Используйте JPG, PNG или WebP до 20 мегапикселей") from exc

def photo_path(value,org,product_id):
    if not isinstance(value,str) or not value.startswith(PREFIX): return None
    path=value[len(PREFIX):]
    if not path.startswith(f"{org}/{product_id}/") or ".." in path: return None
    return path

def sign_photos(client,rows,org):
    paths=[photo_path(row.get("image_url"),org,row["id"]) for row in rows]
    valid=list(dict.fromkeys(path for path in paths if path))
    signed={}
    if valid:
        try:
            signed={x["path"]:x.get("signedURL") or x.get("signedUrl") for x in client.storage.from_(BUCKET).create_signed_urls(valid,3600) if x.get("path")}
        except Exception:
            logging.getLogger(__name__).warning("Product photo links temporarily unavailable")
    for row,path in zip(rows,paths):
        old=row.get("image_url")
        row["photo_attached"]=bool(path)
        row["image_url"]=signed.get(path) if path else old if isinstance(old,str) and old.startswith("https://") else None
    return rows

def _remove(client,path):
    if not path:return
    try:client.storage.from_(BUCKET).remove([path])
    except Exception:logging.getLogger(__name__).warning("Unused product photo awaits cleanup")

def update_photo(client,org,product_id,data):
    rows=client.table("products").select("id,image_url").eq("organization_id",org).eq("id",product_id).limit(1).execute().data
    if not rows:raise HTTPException(404,"Блюдо или товар не найден")
    old=rows[0].get("image_url")
    key=None;url=None
    if data is not None:
        encoded=normalize_photo(data)
        key=f"{org}/{product_id}/{uuid4()}.jpg"
        try:
            client.storage.from_(BUCKET).upload(key,encoded,{"content-type":"image/jpeg","cache-control":"3600","upsert":"false"})
            result=client.storage.from_(BUCKET).create_signed_url(key,3600)
            url=result.get("signedURL") or result.get("signedUrl")
            if not url:raise RuntimeError("Photo URL unavailable")
        except Exception as exc:
            _remove(client,key)
            raise HTTPException(503,"Не удалось загрузить фото. Попробуйте ещё раз") from exc
    try:
        query=client.table("products").update({"image_url":PREFIX+key if key else None}).eq("organization_id",org).eq("id",product_id)
        query=query.eq("image_url",old) if old is not None else query.is_("image_url","null")
        changed=query.execute().data
    except Exception as exc:
        _remove(client,key)
        raise HTTPException(503,"Фото не сохранено. Попробуйте ещё раз") from exc
    if not changed:
        _remove(client,key)
        raise HTTPException(409,"Фото уже изменено в другом окне. Обновите техкарту")
    _remove(client,photo_path(old,org,product_id))
    return {"image_url":url,"photo_attached":bool(key)}
