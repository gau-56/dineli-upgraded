import PDFDocument from 'pdfkit';
import { desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { customerFeedback, orders } from '../db/schema.ts';
import { getAdvancedAnalytics, getCafeDashboardMetrics, resolveDateRange } from './analytics.ts';

export type ExportReportType = 'revenue' | 'orders' | 'menu' | 'feedback';

function csvCell(value: unknown): string {
  let str = value === null || value === undefined ? '' : String(value);
  // Protect against spreadsheet CSV formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [headers.map(csvCell).join(',')];
  for (const r of rows) {
    lines.push(r.map(csvCell).join(','));
  }
  return lines.join('\r\n');
}

export async function generateCsvExport(params: {
  type: ExportReportType;
  cafeId: number;
  organizationId: number;
  cafeName: string;
  currency: string;
  period?: string;
}): Promise<{ filename: string; content: string }> {
  const range = resolveDateRange(params.period ?? '30days');

  if (params.type === 'revenue') {
    const dash = await getCafeDashboardMetrics(params.cafeId, range);
    return {
      filename: `dineli-revenue-${range.preset}.csv`,
      content: toCsv(
        ['Date', 'Label', 'Orders', `Revenue (${params.currency})`],
        dash.revenueTrend.map((d) => [d.iso, d.label, d.orders, d.revenue.toFixed(2)])
      ),
    };
  }

  if (params.type === 'orders') {
    const rows = await db
      .select()
      .from(orders)
      .where(eq(orders.cafeId, params.cafeId))
      .orderBy(desc(orders.createdAt));

    const filtered = rows.filter(
      (o) => o.createdAt >= range.start && o.createdAt <= range.end
    );

    return {
      filename: `dineli-orders-${range.preset}.csv`,
      content: toCsv(
        ['Order Number', 'Customer', 'Phone', 'Status', `Total (${params.currency})`, 'Notes', 'Created At'],
        filtered.map((o) => [
          o.orderNumber,
          o.customerName || 'Guest',
          o.customerPhone || '',
          o.status,
          o.total.toFixed(2),
          o.notes,
          o.createdAt.toISOString(),
        ])
      ),
    };
  }

  if (params.type === 'menu') {
    const analytics = await getAdvancedAnalytics(params.cafeId, params.organizationId, range);
    return {
      filename: `dineli-menu-performance-${range.preset}.csv`,
      content: toCsv(
        ['Item Name', 'Category', 'Dietary', `Price (${params.currency})`, 'Units Sold', `Revenue (${params.currency})`, 'Available'],
        analytics.menu.allItemPerformance.map((m) => [
          m.name,
          m.category,
          m.dietaryType,
          m.price.toFixed(2),
          m.quantity,
          m.revenue.toFixed(2),
          m.isAvailable ? 'Yes' : 'No',
        ])
      ),
    };
  }

  // feedback
  const fbRows = await db
    .select()
    .from(customerFeedback)
    .where(eq(customerFeedback.cafeId, params.cafeId))
    .orderBy(desc(customerFeedback.createdAt));

  return {
    filename: `dineli-feedback-${range.preset}.csv`,
    content: toCsv(
      ['Date', 'Customer', 'Table', 'Overall (1-5)', 'Food (1-5)', 'Service (1-5)', 'Status', 'Comment'],
      fbRows.map((f) => [
        f.createdAt.toISOString(),
        f.customerName,
        f.tableNumber ?? '',
        f.overallRating,
        f.foodQuality,
        f.serviceQuality,
        f.isResolved ? 'Resolved' : 'Open',
        f.comment,
      ])
    ),
  };
}

export async function generatePdfExport(params: {
  type: ExportReportType;
  cafeId: number;
  organizationId: number;
  cafeName: string;
  currency: string;
  period?: string;
}): Promise<{ filename: string; buffer: Buffer }> {
  const range = resolveDateRange(params.period ?? '30days');
  const [dash, analytics] = await Promise.all([
    getCafeDashboardMetrics(params.cafeId, range),
    getAdvancedAnalytics(params.cafeId, params.organizationId, range),
  ]);

  const doc = new PDFDocument({ margin: 48, size: 'A4' });
  const chunks: Buffer[] = [];

  doc.on('data', (chunk: Buffer) => chunks.push(chunk));

  const pdfDone = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  // Espresso & Ivory Header
  doc.rect(0, 0, doc.page.width, 92).fill('#2B1B12');
  doc
    .fillColor('#F9F5EE')
    .font('Helvetica-Bold')
    .fontSize(20)
    .text('DINELI', 48, 26)
    .font('Helvetica')
    .fontSize(9)
    .fillColor('#C8A46B')
    .text('SCAN. ORDER. REPEAT.  |  BUSINESS REPORT', 48, 52);

  doc
    .fillColor('#F9F5EE')
    .font('Helvetica-Bold')
    .fontSize(12)
    .text(params.cafeName, 300, 28, { align: 'right', width: 245 })
    .font('Helvetica')
    .fontSize(9)
    .fillColor('#D8CFC2')
    .text(`Period: ${range.label}`, 300, 48, { align: 'right', width: 245 })
    .text(`Generated: ${new Date().toLocaleString('en-GB')}`, 300, 62, { align: 'right', width: 245 });

  doc.y = 114;
  const reportTitles: Record<ExportReportType, string> = {
    revenue: 'Revenue Performance Report',
    orders: 'Orders Ledger & Fulfillment Report',
    menu: 'Menu Item & Category Performance Report',
    feedback: 'Customer Feedback & Satisfaction Report',
  };

  doc.fillColor('#2B1B12').font('Helvetica-Bold').fontSize(16).text(reportTitles[params.type]);
  doc.moveDown(0.4);

  // KPI strip
  const currencyLabel = params.currency === '₹' ? 'INR ' : `${params.currency} `;
  doc
    .font('Helvetica')
    .fontSize(10)
    .fillColor('#5B4639')
    .text(
      `Total Revenue: ${currencyLabel}${dash.kpis.periodRevenue.toFixed(2)}   |   Orders: ${dash.kpis.totalOrders}   |   Avg Order Value: ${currencyLabel}${dash.kpis.averageOrderValue.toFixed(2)}   |   Completion Rate: ${dash.kpis.completionRate}%`
    );
  doc.moveDown(0.8);
  doc.moveTo(48, doc.y).lineTo(doc.page.width - 48, doc.y).strokeColor('#E2D6C5').stroke();
  doc.moveDown(0.8);

  const drawRow = (cols: string[], widths: number[], isHeader = false) => {
    const startX = 48;
    let x = startX;
    const y = doc.y;
    if (y > doc.page.height - 70) {
      doc.addPage();
    }
    const rowY = doc.y;
    doc
      .font(isHeader ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(isHeader ? 9 : 8.5)
      .fillColor(isHeader ? '#2B1B12' : '#4A382E');

    cols.forEach((col, i) => {
      doc.text(col, x, rowY, { width: widths[i] - 6, ellipsis: true, lineBreak: false });
      x += widths[i];
    });
    doc.y = rowY + (isHeader ? 18 : 15);
    if (isHeader) {
      doc.moveTo(48, doc.y - 3).lineTo(doc.page.width - 48, doc.y - 3).strokeColor('#C8A46B').stroke();
    }
  };

  if (params.type === 'revenue') {
    drawRow(['Date', 'Day', 'Orders', `Revenue (${currencyLabel.trim()})`], [120, 120, 100, 140], true);
    for (const row of dash.revenueTrend) {
      drawRow([row.iso, row.label, String(row.orders), row.revenue.toFixed(2)], [120, 120, 100, 140]);
    }
  } else if (params.type === 'orders') {
    const rows = await db
      .select()
      .from(orders)
      .where(eq(orders.cafeId, params.cafeId))
      .orderBy(desc(orders.createdAt));
    const filtered = rows
      .filter((o) => o.createdAt >= range.start && o.createdAt <= range.end)
      .slice(0, 60);

    drawRow(['Order #', 'Customer', 'Status', `Total (${currencyLabel.trim()})`, 'Date'], [95, 130, 80, 90, 105], true);
    for (const o of filtered) {
      drawRow(
        [
          o.orderNumber,
          o.customerName || 'Guest',
          o.status.toUpperCase(),
          o.total.toFixed(2),
          o.createdAt.toLocaleDateString('en-GB'),
        ],
        [95, 130, 80, 90, 105]
      );
    }
  } else if (params.type === 'menu') {
    drawRow(['Menu Item', 'Category', 'Sold', `Revenue (${currencyLabel.trim()})`, 'Status'], [170, 110, 60, 95, 65], true);
    for (const m of analytics.menu.allItemPerformance) {
      drawRow(
        [m.name, m.category, String(m.quantity), m.revenue.toFixed(2), m.isAvailable ? 'Active' : 'Paused'],
        [170, 110, 60, 95, 65]
      );
    }
  } else {
    const fbRows = await db
      .select()
      .from(customerFeedback)
      .where(eq(customerFeedback.cafeId, params.cafeId))
      .orderBy(desc(customerFeedback.createdAt));
    drawRow(['Guest', 'Overall', 'Food', 'Service', 'Comment'], [95, 55, 50, 55, 245], true);
    for (const f of fbRows.slice(0, 45)) {
      drawRow(
        [
          f.customerName,
          `${f.overallRating}/5`,
          `${f.foodQuality}/5`,
          `${f.serviceQuality}/5`,
          f.comment || '-',
        ],
        [95, 55, 50, 55, 245]
      );
    }
  }

  doc.end();
  const buffer = await pdfDone;
  return {
    filename: `dineli-${params.type}-${range.preset}.pdf`,
    buffer,
  };
}
