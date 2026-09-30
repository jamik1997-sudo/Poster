# Deployment

## Frontend — Vercel
Root repository: monorepo. Web app is in apps/web.
Environment:
- NEXT_PUBLIC_API_URL
- NEXT_PUBLIC_SUPABASE_URL
- NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY

## Backend — Render
Blueprint: render.yaml
Secrets:
- SUPABASE_SERVICE_KEY (server only)
- CORS_ORIGINS

## Database — Supabase
Project: Poster POS
Ref: dfqyxseadsyioyefokhv
Region: ap-south-1

Never expose SUPABASE_SERVICE_KEY to browser, Vercel NEXT_PUBLIC variables, desktop bundle, or Git.
