import "./globals.css";
import { AppearanceProvider } from "@/components/shell";
export const metadata = {
  title: "Moka Agent | Reception sandbox",
  description:
    "Fictional clinic data only. Not approved for live patient data.",
  robots: { index: false, follow: false },
};
const theme = `(()=>{let m='system';try{m=localStorage.getItem('moka.mode')||m}catch{}const r=document.documentElement;r.dataset.mode=m;r.classList.toggle('dark',m==='dark'||(m==='system'&&matchMedia('(prefers-color-scheme: dark)').matches))})()`;
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: theme }} />
      </head>
      <body>
        <AppearanceProvider>{children}</AppearanceProvider>
      </body>
    </html>
  );
}
