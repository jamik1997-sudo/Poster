from threading import local
from supabase import create_client
from .config import settings

_clients=local()

class ThreadLocalSupabase:
    """Supabase's sync HTTP client owns a mutable HTTP/2 connection pool.

    FastAPI executes sync requests concurrently in worker threads, therefore a
    single process-wide client can corrupt active streams under café dashboard
    fan-out. Keep one client per worker thread while preserving the existing
    query API used by the routes.
    """
    def _client(self):
        client=getattr(_clients,"client",None)
        if client is None:
            client=create_client(settings.supabase_url,settings.supabase_service_key)
            _clients.client=client
        return client

    def __getattr__(self,name):
        return getattr(self._client(),name)

supabase=ThreadLocalSupabase()
