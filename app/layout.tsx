import type {Metadata} from 'next';
import './globals.css'; // Global styles

export const metadata: Metadata = {
  title: 'Flighter | Live aircraft overhead',
  description: 'Live ADS-B flights on a simulated LED matrix.',
  applicationName: 'Flighter',
  openGraph: {
    title: 'Flighter',
    description: 'A fullscreen LED-style display for live aircraft nearby.',
    type: 'website',
    siteName: 'Asrar Farooq',
  },
  twitter: {
    card: 'summary',
    title: 'Flighter',
    description: 'Live nearby flights rendered as a simulated LED matrix.',
  },
};

export default function RootLayout({children}: {children: React.ReactNode}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
