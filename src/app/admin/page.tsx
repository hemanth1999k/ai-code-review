import { redirect } from 'next/navigation';

/** The old address of the repository switches. */
export default function AdminPage() {
  redirect('/repositories');
}
