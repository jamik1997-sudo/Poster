import type { NextConfig } from "next";
const desktop=process.env.DESKTOP_BUILD==="1";
const nextConfig: NextConfig = desktop ? {reactStrictMode:true,output:"export",images:{unoptimized:true}} : {reactStrictMode:true};
export default nextConfig;
