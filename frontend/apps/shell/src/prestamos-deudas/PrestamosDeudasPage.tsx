import { usePageTitle } from '../seo/usePageTitle';
import { LoansWorkspace } from '../loans/LoansWorkspace';

export function PrestamosDeudasPage() {
  usePageTitle('Deudas y préstamos', { noindex: true });
  return <LoansWorkspace />;
}
