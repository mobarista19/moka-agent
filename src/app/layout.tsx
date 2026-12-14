import "./globals.css";
import { Newsreader, DM_Sans } from "next/font/google";
import { AppearanceProvider } from "@/components/shell";

const newsreader = Newsreader({
  weight: ["400", "500"],
  subsets: ["latin"],
  variable: "--font-newsreader",
  display: "swap",
});
const dmSans = DM_Sans({
  weight: ["400", "500", "600"],
  subsets: ["latin"],
  variable: "--font-dm-sans",
  display: "swap",
});

export const metadata = {
  title: "Moka Agent | Reception sandbox",
  description:
    "Fictional clinic data only. Not approved for live patient data.",
  robots: { index: false, follow: false },
};
// Dark is the default; a saved 'light' | 'dark' | 'system' choice wins.
const theme = `(()=>{let m='dark';try{const s=localStorage.getItem('moka.mode');if(s==='light'||s==='dark'||s==='system')m=s}catch{}const r=document.documentElement;r.dataset.mode=m;r.classList.toggle('dark',m==='dark'||(m==='system'&&matchMedia('(prefers-color-scheme: dark)').matches))})()`;
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${newsreader.variable} ${dmSans.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: theme }} />
      </head>
      <body>
        <AppearanceProvider>{children}</AppearanceProvider>
      </body>
    </html>
  );
}
