import type { Metadata } from "next";
import "./globals.css";
import {PwaRegister} from "@/components/PwaRegister";
import {LocaleProvider} from "@/components/LocaleProvider";
export const metadata: Metadata={title:"Poster POS Next",description:"POS и управление магазином/кафе",manifest:"/manifest.webmanifest"};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="ru"><body><PwaRegister/><LocaleProvider/>{children}</body></html>}
