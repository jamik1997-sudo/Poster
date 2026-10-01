import type { NextConfig } from "next";
const desktop=process.env.DESKTOP_BUILD==="1";
const securityHeaders=[{key:"X-Content-Type-Options",value:"nosniff"},{key:"X-Frame-Options",value:"DENY"},{key:"Referrer-Policy",value:"strict-origin-when-cross-origin"},{key:"Permissions-Policy",value:"camera=(), microphone=(), geolocation=()"}];
const nextConfig: NextConfig = desktop ? {reactStrictMode:true,output:"export",images:{unoptimized:true}} : {reactStrictMode:true,async headers(){return[{source:"/:path*",headers:securityHeaders}]}};
export default nextConfig;
