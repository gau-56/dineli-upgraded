import { GEMINI_MODEL, getGeminiClient } from '../lib/gemini.ts';
import { getAdvancedAnalytics, getCafeDashboardMetrics, resolveDateRange } from './analytics.ts';

export interface IntelligenceInsight {
  id: string;
  category: 'revenue' | 'menu' | 'operations' | 'aov' | 'customer' | 'opportunity';
  priority: 'high' | 'medium' | 'low';
  title: string;
  explanation: string;
  metricBadge: string;
  recommendation: string;
}

export interface DineliIntelligenceReport {
  generatedAt: string;
  engineMode: 'gemini-grounded' | 'deterministic-rules';
  cafeName: string;
  currency: string;
  periodLabel: string;
  executiveSummary: string;
  dailyBriefing: string[];
  weeklyHighlights: Array<{ label: string; value: string; detail: string }>;
  insights: IntelligenceInsight[];
}

export async function generateDineliIntelligence(params: {
  cafeId: number;
  organizationId: number;
  cafeName: string;
  currency: string;
  period?: string;
}): Promise<DineliIntelligenceReport> {
  const range = resolveDateRange(params.period ?? '30days');
  const [dashboard, analytics] = await Promise.all([
    getCafeDashboardMetrics(params.cafeId, range),
    getAdvancedAnalytics(params.cafeId, params.organizationId, range),
  ]);

  const { kpis } = dashboard;
  const { menu, orders, customers } = analytics;
  const currency = params.currency;
  const insights: IntelligenceInsight[] = [];

  // 1. Highest Revenue Dish
  const topRevenueItem = [...menu.allItemPerformance].sort((a, b) => b.revenue - a.revenue)[0];
  if (topRevenueItem && topRevenueItem.revenue > 0 && kpis.periodRevenue > 0) {
    const sharePct = ((topRevenueItem.revenue / kpis.periodRevenue) * 100).toFixed(1);
    insights.push({
      id: 'top-revenue-dish',
      category: 'revenue',
      priority: 'high',
      title: `${topRevenueItem.name} leads café revenue`,
      explanation: `Generated ${currency}${topRevenueItem.revenue.toFixed(0)} across ${topRevenueItem.quantity} units ordered, accounting for ${sharePct}% of ${range.label.toLowerCase()} revenue.`,
      metricBadge: `${sharePct}% share`,
      recommendation: `Feature ${topRevenueItem.name} in the top banner on QR Table menus and pair it with high-margin desserts to compound ticket value.`,
    });
  }

  // 2. Slow-Moving / Losing Popularity Dishes
  const slowItems = menu.leastSellingItems.filter((i) => i.isAvailable && i.quantity <= 1);
  if (slowItems.length > 0) {
    const names = slowItems.slice(0, 3).map((i) => i.name).join(', ');
    insights.push({
      id: 'slow-movers',
      category: 'menu',
      priority: 'medium',
      title: `${slowItems.length} available dishes show minimal demand`,
      explanation: `${names} recorded ${slowItems[0].quantity === 0 ? 'zero' : 'minimal'} orders in the ${range.label.toLowerCase()} window while remaining active on the menu.`,
      metricBadge: `${slowItems.length} low-velocity`,
      recommendation: `Re-evaluate portion pricing, move these items into a limited-time afternoon combo, or streamline prep complexity.`,
    });
  }

  // 3. Peak Ordering Hours
  if (orders.peakHour) {
    const nextHour = (orders.peakHour.hour + 1) % 24;
    const windowStr = `${String(orders.peakHour.hour).padStart(2, '0')}:00–${String(nextHour).padStart(2, '0')}:00`;
    insights.push({
      id: 'peak-hours',
      category: 'operations',
      priority: 'high',
      title: `Peak demand concentrates around ${windowStr}`,
      explanation: `Order volume hits its highest density during ${windowStr} with ${orders.peakHour.orders} orders (${currency}${orders.peakHour.revenue.toFixed(0)} revenue).`,
      metricBadge: windowStr,
      recommendation: `Pre-batch cold brew bases and schedule full barista + runner coverage 20 minutes prior to ${windowStr} to protect ticket turnaround.`,
    });
  }

  // 4. Top Performing Category
  const topCat = menu.categoryPerformance[0];
  if (topCat && topCat.revenue > 0) {
    insights.push({
      id: 'top-category',
      category: 'menu',
      priority: 'medium',
      title: `${topCat.category} is the strongest category`,
      explanation: `${topCat.category} contributed ${currency}${topCat.revenue.toFixed(0)} across ${topCat.quantity} items sold (${topCat.itemCount} active SKUs).`,
      metricBadge: `${currency}${topCat.revenue.toFixed(0)}`,
      recommendation: `Test a seasonal limited-edition SKU inside ${topCat.category} where guest purchase intent is already proven.`,
    });
  }

  // 5. Average Order Value Opportunity
  if (kpis.totalOrders > 0) {
    const topFood = menu.allItemPerformance.find(
      (i) => i.category.toLowerCase().includes('snack') || i.category.toLowerCase().includes('dessert')
    );
    const targetAov = Math.round(kpis.averageOrderValue * 1.18);
    insights.push({
      id: 'aov-opportunity',
      category: 'aov',
      priority: 'high',
      title: `Lift AOV from ${currency}${kpis.averageOrderValue.toFixed(0)} toward ${currency}${targetAov}`,
      explanation: `Current average order value is ${currency}${kpis.averageOrderValue.toFixed(2)} across ${orders.nonCancelled} fulfilled/active orders.`,
      metricBadge: `AOV ${currency}${kpis.averageOrderValue.toFixed(0)}`,
      recommendation: topFood
        ? `Surface "${topFood.name}" (${currency}${topFood.price}) as an instant 1-tap add-on inside the QR cart drawer before checkout.`
        : `Add a curated beverage + pastry pairing prompt inside the QR checkout drawer to capture incremental attachments.`,
    });
  }

  // 6. Customer Reviews & Sentiment
  if (customers.feedbackTotal > 0) {
    const gap = (customers.avgFood - customers.avgService).toFixed(1);
    const hasServiceGap = customers.avgFood - customers.avgService >= 0.4;
    insights.push({
      id: 'customer-sentiment',
      category: 'customer',
      priority: customers.negativeCount > 0 ? 'high' : 'low',
      title:
        customers.negativeCount > 0
          ? `${customers.negativeCount} guest review(s) flagged attention`
          : `Strong ${customers.avgOverall}/5 guest satisfaction`,
      explanation: `Overall rating averages ${customers.avgOverall}/5 (Food ${customers.avgFood}/5, Service ${customers.avgService}/5) across ${customers.feedbackTotal} reviews.`,
      metricBadge: `${customers.avgOverall} ★`,
      recommendation: hasServiceGap
        ? `Food quality leads service speed by ${gap} points — monitor kitchen-to-table handoff times during peak hours.`
        : `Keep inviting guests to submit quick 1-tap ratings after table service to track branch consistency.`,
    });
  }

  // 7. Repeat Customer Opportunity
  if (customers.identifiableCustomers > 0) {
    insights.push({
      id: 'repeat-customers',
      category: 'opportunity',
      priority: 'medium',
      title: `${customers.repeatRate}% repeat rate among phone-identified guests`,
      explanation: `${customers.repeatCustomers} out of ${customers.identifiableCustomers} guests with recorded phone numbers placed 2 or more orders.`,
      metricBadge: `${customers.repeatRate}% repeat`,
      recommendation: `Encourage optional phone input at QR checkout with a subtle table loyalty perk to expand retention tracking.`,
    });
  }

  if (insights.length === 0) {
    insights.push({
      id: 'bootstrap-data',
      category: 'opportunity',
      priority: 'medium',
      title: 'Awaiting live order volume for pattern detection',
      explanation: `Dineli Intelligence analyzes real PostgreSQL orders, menu velocity, and guest reviews for ${params.cafeName}.`,
      metricBadge: '0 orders',
      recommendation: 'Place test QR orders from Table 1 or populate sample history in Settings to unlock live performance insights.',
    });
  }

  const dailyBriefing: string[] = [
    `Today's revenue stands at ${currency}${kpis.todayRevenue.toFixed(0)} across ${kpis.todayOrders} non-cancelled order(s).`,
    `Active kitchen queue currently holds ${kpis.pendingOrders} pending ticket(s); overall completion rate is ${kpis.completionRate}%.`,
    topRevenueItem && topRevenueItem.revenue > 0
      ? `Top earner in ${range.label.toLowerCase()}: ${topRevenueItem.name} (${topRevenueItem.quantity} sold, ${currency}${topRevenueItem.revenue.toFixed(0)}).`
      : 'No completed dish sales recorded yet in the selected window.',
  ];

  const weeklyHighlights = [
    {
      label: `${range.label} Revenue`,
      value: `${currency}${kpis.periodRevenue.toFixed(0)}`,
      detail: `${kpis.revenueGrowthPct >= 0 ? '+' : ''}${kpis.revenueGrowthPct}% vs previous period`,
    },
    {
      label: 'Avg Order Value',
      value: `${currency}${kpis.averageOrderValue.toFixed(0)}`,
      detail: `${orders.nonCancelled} active/completed tickets`,
    },
    {
      label: 'Guest Satisfaction',
      value: customers.feedbackTotal > 0 ? `${customers.avgOverall}/5` : 'No reviews',
      detail: `${customers.feedbackTotal} verified guest ratings`,
    },
    {
      label: 'Peak Window',
      value: orders.peakHour ? `${String(orders.peakHour.hour).padStart(2, '0')}:00` : 'Pending',
      detail: orders.peakHour ? `${orders.peakHour.orders} orders in peak hour` : 'Needs more orders',
    },
  ];

  let executiveSummary =
    kpis.totalOrders > 0
      ? `${params.cafeName} processed ${kpis.totalOrders} orders generating ${currency}${kpis.periodRevenue.toFixed(0)} (${kpis.revenueGrowthPct >= 0 ? '+' : ''}${kpis.revenueGrowthPct}% vs prior period) with an average ticket of ${currency}${kpis.averageOrderValue.toFixed(0)}. ${topCat ? `${topCat.category} leads category sales` : ''}${orders.peakHour ? ` and demand peaks around ${String(orders.peakHour.hour).padStart(2, '0')}:00.` : '.'}`
      : `${params.cafeName} has ${kpis.menuCount} menu items and ${kpis.tableCount} QR tables configured. Dineli Intelligence will surface revenue and menu insights automatically as customer orders arrive.`;

  let engineMode: 'gemini-grounded' | 'deterministic-rules' = 'deterministic-rules';

  // Modular optional LLM refinement strictly grounded in computed DB facts
  const ai = getGeminiClient();
  if (ai && kpis.totalOrders > 0) {
    try {
      const factPacket = {
        cafeName: params.cafeName,
        currency,
        periodLabel: range.label,
        kpis,
        topDish: topRevenueItem ?? null,
        topCategory: topCat ?? null,
        peakHour: orders.peakHour,
        customerStats: {
          avgOverall: customers.avgOverall,
          avgFood: customers.avgFood,
          avgService: customers.avgService,
          negativeCount: customers.negativeCount,
        },
      };

      const resp = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `You are Dineli Intelligence, a concise hospitality business advisor. Using ONLY the verified JSON numbers below (do not invent any number), write a sharp 2-sentence executive summary for the café owner:\n${JSON.stringify(factPacket)}`,
      });
      const text = resp.text?.trim();
      if (text && text.length > 20) {
        executiveSummary = text;
        engineMode = 'gemini-grounded';
      }
    } catch (err) {
      console.warn('Gemini refinement skipped, using deterministic intelligence engine:', err);
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    engineMode,
    cafeName: params.cafeName,
    currency,
    periodLabel: range.label,
    executiveSummary,
    dailyBriefing,
    weeklyHighlights,
    insights,
  };
}
