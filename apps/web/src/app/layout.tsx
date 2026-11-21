import type { Metadata, Viewport } from "next";
import "./design-tokens.css";
import "./globals.css";
import {PwaRegister} from "@/components/PwaRegister";
import {LocaleProvider} from "@/components/LocaleProvider";
import {OfflineStatus} from "@/components/OfflineStatus";
import {DesktopUpdater} from "@/components/DesktopUpdater";
export const metadata: Metadata={title:"Poster POS Next",description:"POS и управление магазином/кафе",manifest:"/manifest.webmanifest"};
export const viewport:Viewport={width:"device-width",initialScale:1,viewportFit:"cover"};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="ru"><body><PwaRegister/><LocaleProvider/><OfflineStatus/><DesktopUpdater/>{children}</body></html>}

