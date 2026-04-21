function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().split('T')[0];
}

export interface UsageRecord {
  apiName: string;
  callerId: string;
  callCount: number;
  date: string;
}

export const MOCK_API_USAGE: UsageRecord[] = [
  { apiName: 'payment-api',   callerId: 'consumer-001', callCount: 4320, date: daysAgo(0) },
  { apiName: 'payment-api',   callerId: 'consumer-002', callCount: 2100, date: daysAgo(0) },
  { apiName: 'payment-api',   callerId: 'consumer-003', callCount:  980, date: daysAgo(0) },
  { apiName: 'payment-api',   callerId: 'consumer-001', callCount: 3870, date: daysAgo(1) },
  { apiName: 'payment-api',   callerId: 'consumer-002', callCount: 1950, date: daysAgo(1) },

  { apiName: 'user-api',      callerId: 'consumer-001', callCount: 6100, date: daysAgo(0) },
  { apiName: 'user-api',      callerId: 'consumer-004', callCount: 3300, date: daysAgo(0) },
  { apiName: 'user-api',      callerId: 'consumer-002', callCount: 1200, date: daysAgo(0) },
  { apiName: 'user-api',      callerId: 'consumer-001', callCount: 5900, date: daysAgo(1) },

  { apiName: 'inventory-api', callerId: 'consumer-003', callCount: 2800, date: daysAgo(0) },
  { apiName: 'inventory-api', callerId: 'consumer-005', callCount: 1750, date: daysAgo(0) },
  { apiName: 'inventory-api', callerId: 'consumer-003', callCount: 2650, date: daysAgo(1) },

  { apiName: 'order-api',     callerId: 'consumer-002', callCount: 5500, date: daysAgo(0) },
  { apiName: 'order-api',     callerId: 'consumer-001', callCount: 4100, date: daysAgo(0) },
  { apiName: 'order-api',     callerId: 'consumer-004', callCount: 2200, date: daysAgo(0) },
  { apiName: 'order-api',     callerId: 'consumer-002', callCount: 5200, date: daysAgo(1) },

  { apiName: 'catalog-api',   callerId: 'consumer-005', callCount: 3600, date: daysAgo(0) },
  { apiName: 'catalog-api',   callerId: 'consumer-003', callCount: 1400, date: daysAgo(0) },
  { apiName: 'catalog-api',   callerId: 'consumer-005', callCount: 3300, date: daysAgo(2) },
];
