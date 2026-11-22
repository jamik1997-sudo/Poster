import os
import sys
import unittest

os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_SERVICE_KEY", "test-service-key")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.main import OrganizationSettingsIn


class OrganizationSettingsModelTests(unittest.TestCase):
    def test_new_sections_have_safe_defaults_for_existing_clients(self):
        body = OrganizationSettingsIn.model_validate({
            "organization_id": "00000000-0000-0000-0000-000000000001",
            "orders": {"auto_accept": False, "order_prefix": "", "default_source": "pos"},
            "delivery": {"enabled": False, "minimum_order": 0, "delivery_fee": 0, "radius_km": 0},
            "security": {"require_manager_pin_for_refund": True, "idle_timeout_minutes": 30, "require_strong_password": True},
            "receipt": {},
        })
        self.assertEqual(body.company.timezone, "Asia/Tashkent")
        self.assertEqual(body.company.currency, "UZS")
        self.assertTrue(body.cash.require_shift)
        self.assertFalse(body.administration.allow_negative_stock)
        self.assertIn("cash", body.payment.enabled_methods)
        self.assertEqual(body.payment.enabled_methods, ["cash", "card", "mixed"])


if __name__ == "__main__":
    unittest.main()
