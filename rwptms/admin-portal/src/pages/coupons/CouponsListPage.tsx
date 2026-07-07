import { useEffect, useState } from 'react';
import { listCoupons, createCoupon } from '../../api/billing-admin';
import { PageHeader } from '../../components/PageHeader';
import { Button, Card, Input, Table } from '../../components/ui';

export function CouponsListPage() {
  const [items, setItems] = useState<unknown[]>([]);
  const [code, setCode] = useState('');
  const [discount, setDiscount] = useState('20');
  const [planId, setPlanId] = useState('');

  const load = () => listCoupons().then((r) => setItems(r.items ?? []));

  useEffect(() => {
    load().catch(console.error);
  }, []);

  const onCreate = async () => {
    await createCoupon({
      couponCode: code,
      name: code,
      discountPercent: discount,
      planId,
      durationMonths: 3,
      maxRedemptions: 100,
    });
    setCode('');
    await load();
  };

  return (
    <div>
      <PageHeader title="Coupons" subtitle="Promo codes for subscription plans" />
      <Card title="Create coupon">
        <Input placeholder="LAUNCH20" value={code} onChange={(e) => setCode(e.target.value)} />
        <Input placeholder="Discount %" value={discount} onChange={(e) => setDiscount(e.target.value)} />
        <Input placeholder="Plan UUID" value={planId} onChange={(e) => setPlanId(e.target.value)} />
        <Button onClick={onCreate}>Create</Button>
      </Card>
      <Card title="Active coupons">
        <Table
          columns={['Code', 'Discount', 'Used', 'Active']}
          rows={(items as Array<Record<string, unknown>>).map((o) => [
            String(o.couponCode ?? ''),
            String(o.discountPercent ?? ''),
            String(o.redemptionsUsed ?? 0),
            o.isActive ? 'yes' : 'no',
          ])}
        />
      </Card>
    </div>
  );
}
