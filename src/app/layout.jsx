import './globals.css';
import Providers from './providers';
import { AppShell } from '../components/Layout';

export const metadata = {
  title: 'Shaadi Seating Solver',
  description:
    'Seat hundreds of wedding guests, explain every rule, and repair the plan with a few moves when a family RSVPs late.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
      </body>
    </html>
  );
}
