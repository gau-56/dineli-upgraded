import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  cafes,
  cafeTables,
  customerFeedback,
  menuCategories,
  menuItems,
  orderItems,
  orders,
  staffActivityLogs,
} from '../db/schema.ts';

export type DatePreset = 'today' | 'yesterday' | '7days' | '30days' | 'month' | 'custom';

export interface DateRange {
  preset: DatePreset;
  label: string;
  start: Date;
  end: Date;
  prevStart: Date;
  prevEnd: Date;
}

export function resolveDateRange(
  presetRaw?: unknown,
  customStart?: unknown,
  customEnd?: unknown
): DateRange {
  const now = new Date();
  const presetStr = String(presetRaw ?? '7days').trim();
  const preset: DatePreset = ['today', 'yesterday', '7days', '30days', 'month', 'custom'].includes(
    presetStr
  )
    ? (presetStr as DatePreset)
    : '7days';

  const startOfDay = (d: Date) => {
    const c = new Date(d);
    c.setHours(0, 0, 0, 0);
    return c;
  };
  const endOfDay = (d: Date) => {
    const c = new Date(d);
    c.setHours(23, 59, 59, 999);
    return c;
  };

  let start = startOfDay(new Date(now.getTime() - 6 * 86400000));
  let end = endOfDay(now);
  let label = 'Last 7 Days';

  if (preset === 'today') {
    start = startOfDay(now);
    end = endOfDay(now);
    label = 'Today';
  } else if (preset === 'yesterday') {
    const y = new Date(now.getTime() - 86400000);
    start = startOfDay(y);
    end = endOfDay(y);
    label = 'Yesterday';
  } else if (preset === '30days') {
    start = startOfDay(new Date(now.getTime() - 29 * 86400000));
    end = endOfDay(now);
    label = 'Last 30 Days';
  } else if (preset === 'month') {
    start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    end = endOfDay(now);
    label = 'This Month';
  } else if (preset === 'custom') {
    const parsedStart = customStart ? new Date(String(customStart)) : null;
    const parsedEnd = customEnd ? new Date(String(customEnd)) : null;
    if (
      parsedStart &&
      parsedEnd &&
      !Number.isNaN(parsedStart.getTime()) &&
      !Number.isNaN(parsedEnd.getTime())
    ) {
      start = startOfDay(parsedStart <= parsedEnd ? parsedStart : parsedEnd);
      end = endOfDay(parsedEnd >= parsedStart ? parsedEnd : parsedStart);
      label = `${start.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} – ${end.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}`;
    } else {
      label = 'Last 7 Days';
    }
  }

  const durationMs = Math.max(86400000, end.getTime() - start.getTime() + 1);
  const prevEnd = new Date(start.getTime() - 1);
  const prevStart = new Date(prevEnd.getTime() - durationMs + 1);

  return { preset, label, start, end, prevStart, prevEnd };
}

export async function getCafeDashboardMetrics(cafeId: number, range: DateRange) {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);

  const [allCafeOrders, allOrderLines, allItems, allCats, allTables, recentActivity, feedbackRows] =
    await Promise.all([
      db.select().from(orders).where(eq(orders.cafeId, cafeId)).orderBy(desc(orders.createdAt)),
      db.select().from(orderItems).where(eq(orderItems.cafeId, cafeId)),
      db.select().from(menuItems).where(eq(menuItems.cafeId, cafeId)),
      db.select().from(menuCategories).where(eq(menuCategories.cafeId, cafeId)),
      db.select().from(cafeTables).where(eq(cafeTables.cafeId, cafeId)),
      db
        .select()
        .from(staffActivityLogs)
        .where(eq(staffActivityLogs.cafeId, cafeId))
        .orderBy(desc(staffActivityLogs.createdAt))
        .limit(12),
      db
        .select()
        .from(customerFeedback)
        .where(eq(customerFeedback.cafeId, cafeId))
        .orderBy(desc(customerFeedback.createdAt)),
    ]);

  const tableMap = new Map(allTables.map((t) => [t.id, t]));
  const catMap = new Map(allCats.map((c) => [c.id, c.name]));
  const itemMap = new Map(allItems.map((i) => [i.id, i]));

  const inRange = allCafeOrders.filter(
    (o) => o.createdAt >= range.start && o.createdAt <= range.end
  );
  const inPrevRange = allCafeOrders.filter(
    (o) => o.createdAt >= range.prevStart && o.createdAt <= range.prevEnd
  );
  const todayOrders = allCafeOrders.filter(
    (o) => o.createdAt >= todayStart && o.createdAt <= todayEnd
  );

  const nonCancelledToday = todayOrders.filter((o) => o.status !== 'cancelled');
  const todayRevenue = nonCancelledToday.reduce((sum, o) => sum + o.total, 0);

  const nonCancelledPeriod = inRange.filter((o) => o.status !== 'cancelled');
  const prevNonCancelled = inPrevRange.filter((o) => o.status !== 'cancelled');

  const periodRevenue = nonCancelledPeriod.reduce((sum, o) => sum + o.total, 0);
  const prevRevenue = prevNonCancelled.reduce((sum, o) => sum + o.total, 0);

  const revenueGrowthPct =
    prevRevenue > 0
      ? Number((((periodRevenue - prevRevenue) / prevRevenue) * 100).toFixed(1))
      : periodRevenue > 0
        ? 100
        : 0;

  const totalOrders = inRange.length;
  const completedOrders = inRange.filter((o) => o.status === 'served').length;
  const pendingOrders = inRange.filter((o) =>
    ['new', 'preparing', 'ready'].includes(o.status)
  ).length;
  const cancelledOrders = inRange.filter((o) => o.status === 'cancelled').length;

  const averageOrderValue =
    nonCancelledPeriod.length > 0 ? periodRevenue / nonCancelledPeriod.length : 0;
  const completionRate =
    totalOrders > 0 ? Number(((completedOrders / totalOrders) * 100).toFixed(1)) : 0;

  // Popular dishes in selected period
  const validPeriodOrderIds = new Set(nonCancelledPeriod.map((o) => o.id));
  const itemAgg = new Map<
    string,
    { menuItemId: number | null; name: string; category: string; quantity: number; revenue: number }
  >();

  for (const line of allOrderLines) {
    if (!validPeriodOrderIds.has(line.orderId)) continue;
    const item = line.menuItemId ? itemMap.get(line.menuItemId) : undefined;
    const category = item?.categoryId ? catMap.get(item.categoryId) ?? 'Uncategorized' : 'Menu';
    const key = String(line.menuItemId ?? line.itemName);
    const existing = itemAgg.get(key) ?? {
      menuItemId: line.menuItemId,
      name: line.itemName,
      category,
      quantity: 0,
      revenue: 0,
    };
    existing.quantity += line.quantity;
    existing.revenue += line.subtotal;
    itemAgg.set(key, existing);
  }

  const popularDishes = Array.from(itemAgg.values())
    .sort((a, b) => b.revenue - a.revenue || b.quantity - a.quantity)
    .slice(0, 6);

  // Daily series over selected range (up to 30 days bucket or actual days)
  const dayBuckets = new Map<string, { label: string; iso: string; revenue: number; orders: number }>();
  const spanDays = Math.min(
    90,
    Math.max(1, Math.ceil((range.end.getTime() - range.start.getTime()) / 86400000))
  );
  for (let i = 0; i < spanDays; i++) {
    const d = new Date(range.start.getTime() + i * 86400000);
    const iso = d.toISOString().slice(0, 10);
    dayBuckets.set(iso, {
      label: d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }),
      iso,
      revenue: 0,
      orders: 0,
    });
  }

  for (const ord of nonCancelledPeriod) {
    const iso = ord.createdAt.toISOString().slice(0, 10);
    const bucket = dayBuckets.get(iso);
    if (bucket) {
      bucket.revenue += ord.total;
      bucket.orders += 1;
    }
  }

  const recentOrders = inRange.slice(0, 10).map((ord) => {
    const tbl = ord.tableId ? tableMap.get(ord.tableId) : null;
    const lines = allOrderLines.filter((l) => l.orderId === ord.id);
    return {
      id: ord.id,
      orderNumber: ord.orderNumber,
      tableNumber: tbl ? tbl.tableNumber : null,
      tableLabel: tbl ? tbl.label || `Table ${tbl.tableNumber}` : 'Takeaway',
      customerName: ord.customerName || 'Guest',
      status: ord.status,
      total: ord.total,
      itemCount: lines.reduce((s, l) => s + l.quantity, 0),
      createdAt: ord.createdAt.toISOString(),
    };
  });

  const avgRating =
    feedbackRows.length > 0
      ? Number(
          (
            feedbackRows.reduce((s, f) => s + f.overallRating, 0) / feedbackRows.length
          ).toFixed(2)
        )
      : 0;

  return {
    range: {
      preset: range.preset,
      label: range.label,
      start: range.start.toISOString(),
      end: range.end.toISOString(),
    },
    kpis: {
      todayRevenue: Number(todayRevenue.toFixed(2)),
      todayOrders: nonCancelledToday.length,
      periodRevenue: Number(periodRevenue.toFixed(2)),
      previousPeriodRevenue: Number(prevRevenue.toFixed(2)),
      revenueGrowthPct,
      totalOrders,
      averageOrderValue: Number(averageOrderValue.toFixed(2)),
      completedOrders,
      pendingOrders,
      cancelledOrders,
      completionRate,
      avgRating,
      feedbackCount: feedbackRows.length,
      menuCount: allItems.length,
      tableCount: allTables.length,
    },
    revenueTrend: Array.from(dayBuckets.values()),
    popularDishes,
    recentOrders,
    recentActivity: recentActivity.map((a) => ({
      id: a.id,
      actorName: a.actorName,
      actorRole: a.actorRole,
      action: a.action,
      details: a.details,
      createdAt: a.createdAt.toISOString(),
    })),
  };
}

export async function getAdvancedAnalytics(
  cafeId: number,
  organizationId: number,
  range: DateRange
) {
  const [
    allCafeOrders,
    allOrderLines,
    allItems,
    allCats,
    feedbackRows,
    orgCafes,
    orgOrders,
  ] = await Promise.all([
    db.select().from(orders).where(eq(orders.cafeId, cafeId)),
    db.select().from(orderItems).where(eq(orderItems.cafeId, cafeId)),
    db.select().from(menuItems).where(eq(menuItems.cafeId, cafeId)),
    db.select().from(menuCategories).where(eq(menuCategories.cafeId, cafeId)),
    db
      .select()
      .from(customerFeedback)
      .where(eq(customerFeedback.cafeId, cafeId))
      .orderBy(desc(customerFeedback.createdAt)),
    db.select().from(cafes).where(eq(cafes.organizationId, organizationId)),
    db
      .select()
      .from(orders)
      .where(
        and(gte(orders.createdAt, range.start), lte(orders.createdAt, range.end))
      ),
  ]);

  const catMap = new Map(allCats.map((c) => [c.id, c.name]));
  const inRange = allCafeOrders.filter(
    (o) => o.createdAt >= range.start && o.createdAt <= range.end
  );
  const nonCancelled = inRange.filter((o) => o.status !== 'cancelled');
  const allNonCancelled = allCafeOrders.filter((o) => o.status !== 'cancelled');

  // 1. Revenue Granularities: daily (last 14d or range), weekly (last 8w), monthly (last 6m), yearly
  const dailyMap = new Map<string, { label: string; revenue: number; orders: number }>();
  const daySpan = Math.min(
    60,
    Math.max(1, Math.ceil((range.end.getTime() - range.start.getTime()) / 86400000))
  );
  for (let i = 0; i < daySpan; i++) {
    const d = new Date(range.start.getTime() + i * 86400000);
    const iso = d.toISOString().slice(0, 10);
    dailyMap.set(iso, {
      label: d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }),
      revenue: 0,
      orders: 0,
    });
  }
  for (const o of nonCancelled) {
    const key = o.createdAt.toISOString().slice(0, 10);
    const entry = dailyMap.get(key);
    if (entry) {
      entry.revenue += o.total;
      entry.orders += 1;
    }
  }

  const weeklyMap = new Map<string, { label: string; revenue: number; orders: number }>();
  for (let w = 7; w >= 0; w--) {
    const d = new Date(Date.now() - w * 7 * 86400000);
    const weekStart = new Date(d);
    weekStart.setDate(d.getDate() - d.getDay());
    weekStart.setHours(0, 0, 0, 0);
    const key = weekStart.toISOString().slice(0, 10);
    weeklyMap.set(key, {
      label: `Wk ${weekStart.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}`,
      revenue: 0,
      orders: 0,
    });
  }
  for (const o of allNonCancelled) {
    const ws = new Date(o.createdAt);
    ws.setDate(ws.getDate() - ws.getDay());
    ws.setHours(0, 0, 0, 0);
    const key = ws.toISOString().slice(0, 10);
    const entry = weeklyMap.get(key);
    if (entry) {
      entry.revenue += o.total;
      entry.orders += 1;
    }
  }

  const monthlyMap = new Map<string, { label: string; revenue: number; orders: number }>();
  for (let m = 5; m >= 0; m--) {
    const d = new Date();
    d.setMonth(d.getMonth() - m, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    monthlyMap.set(key, {
      label: d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' }),
      revenue: 0,
      orders: 0,
    });
  }
  for (const o of allNonCancelled) {
    const key = `${o.createdAt.getFullYear()}-${String(o.createdAt.getMonth() + 1).padStart(2, '0')}`;
    const entry = monthlyMap.get(key);
    if (entry) {
      entry.revenue += o.total;
      entry.orders += 1;
    }
  }

  const yearlyMap = new Map<string, { label: string; revenue: number; orders: number }>();
  for (const o of allNonCancelled) {
    const yr = String(o.createdAt.getFullYear());
    const entry = yearlyMap.get(yr) ?? { label: yr, revenue: 0, orders: 0 };
    entry.revenue += o.total;
    entry.orders += 1;
    yearlyMap.set(yr, entry);
  }

  // 2. Orders by Status & Peak Hours
  const statusCounts: Record<string, number> = {
    new: 0,
    preparing: 0,
    ready: 0,
    served: 0,
    cancelled: 0,
  };
  const hourlyBuckets = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: `${String(hour).padStart(2, '0')}:00`,
    orders: 0,
    revenue: 0,
  }));

  for (const o of inRange) {
    statusCounts[o.status] = (statusCounts[o.status] ?? 0) + 1;
    if (o.status !== 'cancelled') {
      const hr = o.createdAt.getHours();
      hourlyBuckets[hr].orders += 1;
      hourlyBuckets[hr].revenue += o.total;
    }
  }

  const activeHours = hourlyBuckets.filter((h) => h.orders > 0);
  const peakHour = [...hourlyBuckets].sort((a, b) => b.orders - a.orders)[0];

  // 3. Menu & Category Performance (includes 0-order items for least-selling!)
  const validIds = new Set(nonCancelled.map((o) => o.id));
  const itemStats = new Map<
    number,
    {
      id: number;
      name: string;
      category: string;
      price: number;
      quantity: number;
      revenue: number;
      dietaryType: string;
      isAvailable: boolean;
    }
  >();

  for (const mi of allItems) {
    itemStats.set(mi.id, {
      id: mi.id,
      name: mi.name,
      category: mi.categoryId ? catMap.get(mi.categoryId) ?? 'General' : 'General',
      price: mi.price,
      quantity: 0,
      revenue: 0,
      dietaryType: mi.dietaryType,
      isAvailable: mi.isAvailable,
    });
  }

  for (const line of allOrderLines) {
    if (!validIds.has(line.orderId)) continue;
    if (line.menuItemId && itemStats.has(line.menuItemId)) {
      const s = itemStats.get(line.menuItemId)!;
      s.quantity += line.quantity;
      s.revenue += line.subtotal;
    }
  }

  const itemPerformance = Array.from(itemStats.values());
  const bestSellingItems = [...itemPerformance]
    .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue)
    .slice(0, 6);
  const leastSellingItems = [...itemPerformance]
    .sort((a, b) => a.quantity - b.quantity || a.revenue - b.revenue)
    .slice(0, 6);

  const categoryAgg = new Map<string, { category: string; quantity: number; revenue: number; itemCount: number }>();
  for (const item of itemPerformance) {
    const existing = categoryAgg.get(item.category) ?? {
      category: item.category,
      quantity: 0,
      revenue: 0,
      itemCount: 0,
    };
    existing.quantity += item.quantity;
    existing.revenue += item.revenue;
    existing.itemCount += 1;
    categoryAgg.set(item.category, existing);
  }
  const categoryPerformance = Array.from(categoryAgg.values()).sort(
    (a, b) => b.revenue - a.revenue
  );

  // 4. Customer Feedback & Repeat Metrics (strictly from real phone/name identifiers)
  const phoneCounts = new Map<string, number>();
  for (const o of allNonCancelled) {
    const phone = o.customerPhone.trim();
    if (phone) {
      phoneCounts.set(phone, (phoneCounts.get(phone) ?? 0) + 1);
    }
  }
  const identifiableCustomers = phoneCounts.size;
  const repeatCustomers = Array.from(phoneCounts.values()).filter((c) => c >= 2).length;
  const repeatRate =
    identifiableCustomers > 0
      ? Number(((repeatCustomers / identifiableCustomers) * 100).toFixed(1))
      : 0;

  const avgOverall =
    feedbackRows.length > 0
      ? Number((feedbackRows.reduce((s, f) => s + f.overallRating, 0) / feedbackRows.length).toFixed(2))
      : 0;
  const avgFood =
    feedbackRows.length > 0
      ? Number((feedbackRows.reduce((s, f) => s + f.foodQuality, 0) / feedbackRows.length).toFixed(2))
      : 0;
  const avgService =
    feedbackRows.length > 0
      ? Number((feedbackRows.reduce((s, f) => s + f.serviceQuality, 0) / feedbackRows.length).toFixed(2))
      : 0;

  const ratingDistribution = [5, 4, 3, 2, 1].map((stars) => ({
    stars,
    label: `${stars} Star`,
    count: feedbackRows.filter((f) => f.overallRating === stars).length,
  }));

  // 5. Multi-Branch Comparison
  const orgCafeIds = new Set(orgCafes.map((c) => c.id));
  const branchComparison = orgCafes.map((b) => {
    const bOrders = orgOrders.filter((o) => o.cafeId === b.id && orgCafeIds.has(o.cafeId));
    const valid = bOrders.filter((o) => o.status !== 'cancelled');
    const rev = valid.reduce((s, o) => s + o.total, 0);
    return {
      cafeId: b.id,
      name: b.name,
      slug: b.slug,
      branchCode: b.branchCode,
      city: b.city || 'Primary',
      orders: bOrders.length,
      completedOrders: bOrders.filter((o) => o.status === 'served').length,
      revenue: Number(rev.toFixed(2)),
      averageOrderValue: valid.length > 0 ? Number((rev / valid.length).toFixed(2)) : 0,
    };
  });

  return {
    revenueSeries: {
      daily: Array.from(dailyMap.values()),
      weekly: Array.from(weeklyMap.values()),
      monthly: Array.from(monthlyMap.values()),
      yearly: Array.from(yearlyMap.values()).sort((a, b) => a.label.localeCompare(b.label)),
    },
    orders: {
      total: inRange.length,
      nonCancelled: nonCancelled.length,
      completionRate:
        inRange.length > 0
          ? Number(((statusCounts.served / inRange.length) * 100).toFixed(1))
          : 0,
      averageOrderValue:
        nonCancelled.length > 0
          ? Number((nonCancelled.reduce((s, o) => s + o.total, 0) / nonCancelled.length).toFixed(2))
          : 0,
      byStatus: Object.entries(statusCounts).map(([status, count]) => ({ status, count })),
      hourlyDistribution: activeHours.length > 0 ? hourlyBuckets.slice(7, 23) : hourlyBuckets.slice(8, 22),
      peakHour: peakHour && peakHour.orders > 0 ? peakHour : null,
    },
    menu: {
      bestSellingItems,
      leastSellingItems,
      categoryPerformance,
      allItemPerformance: itemPerformance.sort((a, b) => b.revenue - a.revenue),
    },
    customers: {
      identifiableCustomers,
      repeatCustomers,
      repeatRate,
      feedbackTotal: feedbackRows.length,
      avgOverall,
      avgFood,
      avgService,
      negativeCount: feedbackRows.filter((f) => f.overallRating <= 3).length,
      ratingDistribution,
      satisfactionTrend: feedbackRows
        .slice(0, 12)
        .reverse()
        .map((f) => ({
          date: f.createdAt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }),
          overall: f.overallRating,
          food: f.foodQuality,
          service: f.serviceQuality,
        })),
    },
    branchComparison,
  };
}
