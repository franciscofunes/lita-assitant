import 'streamdown/styles.css'
import './globals.css'
import type { Metadata } from 'next'
import localFont from 'next/font/local'

// Bundle Inter rather than fetching Google Fonts during every build.
const inter = localFont({
  src: './fonts/inter-latin-wght-normal.woff2',
  weight: '100 900',
  style: 'normal',
  display: 'swap',
  fallback: ['Arial', 'sans-serif'],
})

export const metadata: Metadata = {
  title: 'LITA | Lleva Tus Cuentas',
  description: 'Asistente financiero de Lleva Tus Cuentas',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="es" className="dark" suppressHydrationWarning>
      <body className={inter.className}>{children}</body>
    </html>
  )
}
