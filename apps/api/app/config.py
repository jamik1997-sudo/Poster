from pydantic_settings import BaseSettings, SettingsConfigDict
class Settings(BaseSettings):
    supabase_url: str
    supabase_service_key: str
    cors_origins: str = "http://localhost:3000"
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    @property
    def origins(self):
        configured = [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]
        # Tauri WebView uses a localhost asset origin on Windows and Android.
        # Keep configured web origins intact; grant only these exact native origins.
        return list(dict.fromkeys([*configured, "http://tauri.localhost", "https://tauri.localhost"]))
settings=Settings()
