'use strict';

function inspectionMetrics(products) {
  const rows = products.filter(row => Object.values(row).some(value => String(value ?? '').trim() !== ''));
  function quantity(row, key) {
    const value = String(row[key] ?? '').trim();
    return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
  }
  function sum(key) {
    const values = rows.map(row => quantity(row, key));
    return values.length && values.every(value => value !== null) ? values.reduce((total, value) => total + value, 0) : null;
  }
  const sampled = sum('抽样数量');
  const defective = sum('不良产品数');
  const usable = rows.every(row => quantity(row, '不良产品数') <= quantity(row, '抽样数量'));
  return { ordered: sum('订单数量'), shipped: sum('出货数量'), sampled, defective,
    rate: usable && sampled > 0 && defective !== null ? defective / sampled : null };
}

function inspectionTotals(records) {
  const passed = records.filter(report => report.result === '合格').length;
  const failed = records.filter(report => report.result === '不合格').length;
  const pending = records.filter(report => report.result === '待定').length;
  const measurable = records.filter(report => report.rate !== null);
  const sampled = measurable.reduce((total, report) => total + report.sampled, 0);
  const defective = measurable.reduce((total, report) => total + report.defective, 0);
  const decided = passed + failed;
  return { passed, failed, pending, sampled, defective, rate: sampled ? defective / sampled : null,
    passRate: decided ? passed / decided : null, failRate: decided ? failed / decided : null };
}

function inspectionSuppliers(records) {
  const suppliers = new Map();
  for (const report of records) {
    if (!suppliers.has(report.supplier)) suppliers.set(report.supplier, []);
    suppliers.get(report.supplier).push(report);
  }
  return Array.from(suppliers, ([name, reports]) => {
    const orders = new Map();
    for (const report of reports) {
      if (!report.order) continue;
      if (!orders.has(report.order)) orders.set(report.order, []);
      orders.get(report.order).push(report);
    }
    const latest = Array.from(orders.values(), inspections => inspections[0]);
    return { name, reports, orders, latest, date: reports[0].date, count: orders.size, ...inspectionTotals(latest) };
  });
}

if (typeof module !== 'undefined') module.exports = { inspectionMetrics, inspectionSuppliers };
