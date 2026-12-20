import { usePageTitle } from '../seo/usePageTitle';
import { LoansWorkspace } from '../loans/LoansWorkspace';

export function PrestamosDeudasPage() {
  usePageTitle('Préstamos y deudas', { noindex: true });
  return <LoansWorkspace />;
}
