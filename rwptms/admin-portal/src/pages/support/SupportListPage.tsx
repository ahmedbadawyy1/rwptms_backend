import { useEffect, useState } from 'react';
import { listSupportTickets } from '../../api/billing-admin';
import { PageHeader } from '../../components/PageHeader';
import { Card, Table } from '../../components/ui';

export function SupportListPage() {
  const [items, setItems] = useState<unknown[]>([]);

  useEffect(() => {
    listSupportTickets().then((r) => setItems(r.items ?? [])).catch(console.error);
  }, []);

  return (
    <div>
      <PageHeader title="Support queue" subtitle="Customer tickets" />
      <Card title="Open tickets">
        <Table
          columns={['Subject', 'Org', 'Status', 'Priority']}
          rows={(items as Array<Record<string, unknown>>).map((t) => [
            String(t.subject ?? ''),
            String(t.orgId ?? '').slice(0, 8),
            String(t.status ?? ''),
            String(t.priority ?? ''),
          ])}
        />
      </Card>
    </div>
  );
}
