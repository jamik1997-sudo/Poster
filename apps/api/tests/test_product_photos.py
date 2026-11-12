import io
import sys
from pathlib import Path
from types import SimpleNamespace
import unittest
from PIL import Image
from fastapi import HTTPException
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from app.product_photos import normalize_photo,update_photo,sign_photos,MAX_BYTES,PREFIX

def png(size=(32,24)):
    out=io.BytesIO();Image.new("RGBA",size,(255,0,0,128)).save(out,"PNG");return out.getvalue()

class Client:
    def __init__(self,old=None,found=True,conflict=False,fail_save=False,fail_upload=False):
        self.old=old;self.found=found;self.conflict=conflict;self.fail_save=fail_save;self.fail_upload=fail_upload
        self.uploads=[];self.removed=[];self.filters=[];self.signed=[];self.written=None;self.storage=self
    def from_(self,bucket):return self
    def upload(self,key,data,options):
        self.uploads.append((key,data,options))
        if self.fail_upload:raise RuntimeError("Storage unavailable")
    def create_signed_url(self,key,seconds):return {"signedURL":"https://test.invalid/"+key}
    def create_signed_urls(self,paths,seconds):
        self.signed.extend(paths);return [{"path":p,"signedURL":"https://test.invalid/"+p} for p in paths]
    def remove(self,paths):self.removed.extend(paths)
    def table(self,table):
        client=self
        class Query:
            def __init__(self):self.write=False
            def select(self,*args):return self
            def update(self,values):self.write=True;client.written=values;return self
            def eq(self,key,value):client.filters.append((key,value));return self
            def is_(self,key,value):client.filters.append((key,value));return self
            def limit(self,*args):return self
            def execute(self):
                if self.write:
                    if client.fail_save:raise RuntimeError("Database unavailable")
                    return SimpleNamespace(data=[] if client.conflict else [{"id":"product"}])
                return SimpleNamespace(data=[{"id":"product","image_url":client.old}] if client.found else [])
        return Query()

class ProductPhotoTests(unittest.TestCase):
    def test_normalizes_and_limits_dimensions(self):
        result=normalize_photo(png((2400,1200)))
        with Image.open(io.BytesIO(result)) as img:
            self.assertEqual(img.format,"JPEG");self.assertEqual(img.size,(1200,600));self.assertEqual(img.mode,"RGB");self.assertFalse(img.getexif())
    def test_rejects_disguised_or_oversized_files(self):
        for data in [b"",b"<svg></svg>",b"not a photo",b"x"*(MAX_BYTES+1)]:
            with self.subTest(size=len(data)),self.assertRaises(HTTPException):normalize_photo(data)
    def test_rejects_excessive_pixel_count(self):
        with self.assertRaises(HTTPException):normalize_photo(png((5000,4100)))
    def test_photo_of_another_firm_is_not_reached(self):
        client=Client(found=False)
        with self.assertRaises(HTTPException) as error:update_photo(client,"org","foreign-product",png())
        self.assertEqual(error.exception.status_code,404);self.assertFalse(client.uploads)
        self.assertIn(("organization_id","org"),client.filters)
    def test_replace_persists_key_and_cleans_old_image(self):
        client=Client(old=PREFIX+"org/product/old.jpg")
        result=update_photo(client,"org","product",png())
        self.assertTrue(result["photo_attached"]);self.assertTrue(client.written["image_url"].startswith(PREFIX+"org/product/"))
        self.assertIn("org/product/old.jpg",client.removed)
    def test_storage_failure_preserves_original(self):
        client=Client(old=PREFIX+"org/product/old.jpg",fail_upload=True)
        with self.assertRaises(HTTPException):update_photo(client,"org","product",png())
        self.assertIsNone(client.written);self.assertNotIn("org/product/old.jpg",client.removed)
    def test_database_failure_cleans_new_upload_only(self):
        client=Client(old=PREFIX+"org/product/old.jpg",fail_save=True)
        with self.assertRaises(HTTPException):update_photo(client,"org","product",png())
        self.assertIn(client.uploads[0][0],client.removed);self.assertNotIn("org/product/old.jpg",client.removed)
    def test_concurrent_edit_does_not_delete_winning_photo(self):
        client=Client(old=PREFIX+"org/product/old.jpg",conflict=True)
        with self.assertRaises(HTTPException) as error:update_photo(client,"org","product",png())
        self.assertEqual(error.exception.status_code,409);self.assertNotIn("org/product/old.jpg",client.removed)
    def test_delete_clears_link_and_private_object(self):
        client=Client(old=PREFIX+"org/product/old.jpg")
        self.assertEqual(update_photo(client,"org","product",None),{"image_url":None,"photo_attached":False})
        self.assertEqual(client.written,{"image_url":None});self.assertEqual(client.removed,["org/product/old.jpg"])
    def test_listing_signs_only_current_org_product_paths(self):
        client=Client();rows=[{"id":"product","image_url":PREFIX+"org/product/one.jpg"},{"id":"other","image_url":PREFIX+"foreign/other/private.jpg"}]
        result=sign_photos(client,rows,"org")
        self.assertEqual(client.signed,["org/product/one.jpg"]);self.assertTrue(result[0]["image_url"].startswith("https://"));self.assertIsNone(result[1]["image_url"])

if __name__=="__main__":unittest.main()
