"""Verify native preflight isolation without connecting to Supabase."""
import os
import sys
import unittest
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("SUPABASE_URL", "https://test.invalid")
os.environ.setdefault("SUPABASE_SERVICE_KEY", "test-only")
from app.config import Settings


class NativeCorsTests(unittest.TestCase):
    def test_preserves_existing_origins_and_deduplicates_native(self):
        settings = Settings(cors_origins="https://poster-xi-two.vercel.app, http://localhost:3000, https://poster-xi-two.vercel.app,http://tauri.localhost")
        self.assertEqual(settings.origins, [
            "https://poster-xi-two.vercel.app",
            "http://localhost:3000",
            "http://tauri.localhost",
            "https://tauri.localhost",
        ])

    def test_preflight_allows_exact_native_and_configured_web_only(self):
        settings = Settings(cors_origins="https://poster-xi-two.vercel.app")
        app = FastAPI()
        app.add_middleware(CORSMiddleware, allow_origins=settings.origins,
                           allow_credentials=True, allow_methods=["*"], allow_headers=["*"])
        client = TestClient(app)
        for origin in ("https://poster-xi-two.vercel.app", "http://tauri.localhost", "https://tauri.localhost"):
            with self.subTest(origin=origin):
                response = client.options("/health", headers={
                    "Origin": origin, "Access-Control-Request-Method": "GET",
                    "Access-Control-Request-Headers": "authorization,content-type,x-organization-id",
                })
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.headers["access-control-allow-origin"], origin)
        for origin in ("https://untrusted.example", "https://tauri.localhost.evil.example", "tauri://localhost"):
            with self.subTest(origin=origin):
                response = client.options("/health", headers={
                    "Origin": origin, "Access-Control-Request-Method": "GET",
                })
                self.assertEqual(response.status_code, 400)
                self.assertNotIn("access-control-allow-origin", response.headers)


if __name__ == "__main__":
    unittest.main()
