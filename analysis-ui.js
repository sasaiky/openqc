'use strict';

function createAnalysisView({ esc, root, draw, picker, renderReport, editReport }) {
  const number = value => value == null ? '—' : value.toLocaleString('zh-CN');
  const percent = value => value == null ? '—' : new Intl.NumberFormat('zh-CN', {
    style: 'percent', maximumFractionDigits: 2
  }).format(value);
  const collator = new Intl.Collator('zh-CN', { numeric: true });
  const tone = result => ({ 合格: 'pass', 不合格: 'fail', 待定: 'pending' })[result] || 'other';
  const resultBadge = value => `<span class="analysis-result ${tone(value)}">${esc(value || '未填写')}</span>`;
  const btn = (action, label, id = '', attributes = '') =>
    `<button type="button" data-act="analysis-${action}" data-id="${esc(id)}" ${attributes}>${esc(label)}</button>`;
  let reports = [], warningCount = 0, expandedSupplier = null, selectedReport = null, detail = null;
  let filters = {}, sortKey = 'date', sortDirection = -1;
  let activeView = 'records';
  let highlightedInspection = null, highlightStartedAt = 0, highlightTimer;
  const recordWindowSize = 5;
  const viewState = new Map();

  async function refresh() {
    const result = await qc.reportList();
    reports = result.reports;
    warningCount = result.warnings;
    selectedReport = detail = null;
  }

  function supplierNames() {
    return [...new Set(reports.map(report => report.supplier).filter(Boolean))].sort(collator.compare);
  }

  function visibleReports(screen) {
    const { keyword = '', start, end, result, supplier } = filters;
    const exactSupplier = supplier && supplierNames().includes(supplier);
    return reports.filter(report =>
      (!start || report.date >= start) && (!end || report.date && report.date <= end) &&
      (screen !== 'records' || !result || report.result === result) &&
      (!supplier || (exactSupplier ? report.supplier === supplier : report.supplier.toLocaleLowerCase().includes(supplier.toLocaleLowerCase()))) &&
      (!keyword || [report.order, report.supplier, report.customer, report.category, ...report.products].some(value =>
        String(value).toLowerCase().includes(keyword.toLowerCase()))));
  }

  function filtersHtml(screen) {
    const names = supplierNames();
    const option = (value, current, label = value) => `<option value="${esc(value)}"${value === current ? ' selected' : ''}>${esc(label)}</option>`;
    const results = ['', '合格', '不合格', '待定'];
    return `<form id="analysis-filters" class="analysis-filters">
      <label>搜索<input name="keyword" type="search" value="${esc(filters.keyword)}" placeholder="采购单号、产品或货号"></label>
      <div class="analysis-filter">供应商${picker.render({label:'供应商',value:filters.supplier,options:names,attributes:'name="supplier"',placeholder:'全部供应商',clearLabel:'全部供应商'})}</div>
      <label>开始日期<input name="start" type="date" value="${esc(filters.start)}"></label>
      <label>结束日期<input name="end" type="date" value="${esc(filters.end)}"></label>
      ${screen === 'records' ? `<label>结论<select name="result">${results.map(value => option(value, filters.result, value || '全部结论')).join('')}</select></label>` : ''}
      <button type="submit" class="catalog-action">筛选</button>${btn('reset', '清除筛选', '', 'class="analysis-link"')}
    </form>`;
  }

  function reportPreview() {
    if (!selectedReport || !detail) return '';
    const report = reports.find(row => row.file === selectedReport);
    return `<section id="analysis-report-preview" class="analysis-preview" aria-label="报告前三部分">
      <div class="analysis-preview-head"><h3 tabindex="-1">${esc(report.order || '验货报告')} · ${esc(report.date || '日期未填写')}</h3>
      <div class="analysis-preview-actions">
        ${btn('folder', '进入文件夹', report.file, 'class="catalog-action"')}
        ${btn('edit', '编辑', report.file, 'class="catalog-action"')}
      </div></div>${renderReport(detail)}</section>`;
  }

  function recordTable(rows, supplierList = false) {
    const columns = [
      ['验货日期', report => esc(report.date || '—'), true],
      ['采购单号', report => esc(report.order || '—'), true],
      ['供应商', report => esc(report.supplier || '—')],
      ['产品／货号', report => esc((report.products[0] || '—') + (report.products.length > 1 ? ` +${report.products.length - 1} 款` : ''))],
      ['结论', report => resultBadge(report.result)],
      ['订单数', report => number(report.ordered), true],
      ['出货数', report => number(report.shipped), true],
      ['抽样数', report => number(report.sampled), true],
      ['不良品数', report => number(report.defective), true],
      ['抽样不良品率', report => percent(report.rate), true]
    ];
    const headers = columns.map(([label]) => `<th scope="col">${label}</th>`).join('');
    const body = rows.map(report => {
      const fields = columns.map(([, render, numeric]) => `<td${numeric ? ' class="analysis-number"' : ''}>${render(report)}</td>`).join('');
      const expanded = selectedReport === report.file;
      const action = btn('report', expanded ? '收起' : '速览', report.file,
        `class="catalog-action" aria-expanded="${expanded}"${expanded ? ' aria-controls="analysis-report-preview"' : ''}`);
      const highlight = supplierList && report.file === highlightedInspection
        ? ` class="analysis-inspection-target" style="--inspection-highlight-delay:${highlightStartedAt - performance.now()}ms"`
        : '';
      return `<tr data-inspection-row="${esc(report.file)}"${highlight}>${fields}<td>${action}</td></tr>
        ${expanded ? `<tr class="analysis-expanded"><td colspan="${columns.length + 1}">${reportPreview()}</td></tr>` : ''}`;
    }).join('');
    const listAttrs = supplierList ? ' id="analysis-inspections" tabindex="0" role="region" aria-labelledby="analysis-inspections-title"' : '';
    return `<div class="analysis-table-wrap"${listAttrs}><table class="analysis-table"><thead class="xui-uibar"><tr>${headers}<th scope="col">报告</th></tr></thead><tbody>${body}</tbody></table></div>`;
  }

  const monthOf = report => report.date.slice(0, 7) || '日期未填写';

  function chart(supplier) {
    const months = new Map();
    for (const report of [...supplier.reports].reverse()) {
      const month = monthOf(report);
      if (!months.has(month)) months.set(month, []);
      months.get(month).push(report);
    }
    if (!months.size) return '<p class="analysis-empty">没有验货记录。</p>';
    const maxRate = supplier.reports.reduce((max, report) => Math.max(max, report.rate ?? 0), 0);
    const scale = Math.max(0.04, Math.ceil(maxRate * 25) / 25);
    const ticks = [1, .75, .5, .25, 0].map(value => `<span>${percent(scale * value)}</span>`).join('');
    const groups = [...months].map(([month, rows]) => `<div class="analysis-month"><div class="analysis-bars">${rows.map(report => {
      const rateLabel = percent(report.rate);
      const label = `${report.order || '采购单号未填写'} · ${report.date || '日期未填写'} · ${rateLabel} · ${report.result || '未填写'} · 抽样 ${number(report.sampled)} 件 / 不良 ${number(report.defective)} 件`;
      const height = ((report.rate ?? 0) / scale) * 100;
      const highlighted = report.file === highlightedInspection;
      const delay = highlighted ? `;--inspection-highlight-delay:${highlightStartedAt - performance.now()}ms` : '';
      return `<div class="analysis-bar-slot">${btn('chart', rateLabel, report.file,
        `class="analysis-bar${report.rate == null ? ' no-rate' : ''}${highlighted ? ' analysis-inspection-target' : ''}" title="${esc(label)}" aria-label="${esc(label)}" aria-controls="analysis-inspections" data-rate="${rateLabel}" style="--bar-height:${height}%${delay}"`)}</div>`;
    }).join('')}</div><div class="analysis-month-name"><span class="analysis-month-marker" aria-hidden="true"></span>
      ${btn('month', month, month, 'class="analysis-month-button" aria-controls="analysis-inspections" title="查看该月最新验货单"')}
      <small>${rows.length} 次</small></div></div>`).join('');
    return `<div class="analysis-chart"><div class="analysis-axis" aria-hidden="true">${ticks}</div><div class="analysis-chart-scroll">${groups}</div></div>`;
  }

  function supplierDetail(supplier) {
    const metrics = [['合格', supplier.passed], ['不合格', supplier.failed], ['待定', supplier.pending],
      ['验货次数', supplier.reports.length], ['累计有效抽样数', supplier.rate == null ? '—' : number(supplier.sampled)],
      ['累计不良品数', supplier.rate == null ? '—' : number(supplier.defective)]];
    const cards = metrics.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('');
    const hasMissingRate = supplier.reports.some(report => report.rate == null);
    return `<div class="analysis-supplier-detail"><h3>验货简报</h3><dl class="analysis-metrics">${cards}</dl>
      <p class="analysis-note">结论和件数取每张采购单在所选日期内的最新验货，合格率与不合格率按已判定订单计算。</p>
      <h3>每次验货的抽样不良品率</h3>
      ${hasMissingRate ? '<p class="analysis-note">— 无有效抽样数据</p>' : ''}${chart(supplier)}
      <h3 id="analysis-inspections-title">验货记录</h3>${recordTable(supplier.reports, true)}
    </div>`;
  }

  function supplierTable(rows) {
    const columns = [['name', '供应商'], ['date', '最近验货日期'], ['count', '已验采购单数'],
      ['passRate', '合格率'], ['failRate', '不合格率'], ['pending', '待定数'], ['rate', '抽样不良品率']];
    const list = inspectionSuppliers(rows);
    list.sort((a, b) => {
      const av = a[sortKey], bv = b[sortKey];
      if (av == null || av === '') return bv == null || bv === '' ? collator.compare(a.name, b.name) : 1;
      if (bv == null || bv === '') return -1;
      return sortDirection * (typeof av === 'number' ? av - bv : collator.compare(av, bv)) || collator.compare(a.name, b.name);
    });
    const headers = columns.map(([key, label]) => {
      const active = key === sortKey;
      const direction = sortDirection > 0 ? 'ascending' : 'descending';
      return `<th scope="col"${active ? ` aria-sort="${direction}"` : ''}>${btn('sort', label + (active ? sortDirection > 0 ? ' ↑' : ' ↓' : ''), key, 'class="catalog-sort"')}</th>`;
    }).join('');
    const body = list.map(supplier => {
      const expanded = expandedSupplier === supplier.name;
      const values = [esc(supplier.name || '供应商未填写'), esc(supplier.date || '—'), number(supplier.count),
        percent(supplier.passRate), percent(supplier.failRate), number(supplier.pending), percent(supplier.rate)];
      return `<tr>${values.map(value => `<td>${value}</td>`).join('')}<td>${btn('supplier', expanded ? '收起' : '展开分析', supplier.name,
        `class="catalog-action" aria-expanded="${expanded}"`)}</td></tr>${expanded ? `<tr class="analysis-expanded"><td colspan="8">${supplierDetail(supplier)}</td></tr>` : ''}`;
    }).join('');
    return `<div class="analysis-table-wrap"><table class="analysis-table"><thead class="xui-uibar"><tr>${headers}<th scope="col">详情</th></tr></thead><tbody>${body}</tbody></table></div>`;
  }

  function view(screen, reportHome = '') {
    if (screen !== activeView) {
      viewState.set(activeView, filters);
      filters = viewState.get(screen) || {};
      selectedReport = detail = null;
      activeView = screen;
    }
    const rows = visibleReports(screen);
    const suppliers = screen === 'suppliers';
    const count = suppliers ? new Set(rows.map(report => report.supplier)).size : rows.length;
    const head = suppliers ? `<div class="head"><h1>供应商分析</h1>${btn('refresh', '刷新', '', 'class="catalog-action"')}</div>` : reportHome;
    return `<main class="library analysis-page">${head}
      ${filtersHtml(screen)}
      <p class="analysis-note">${count} ${suppliers ? '家供应商' : '份报告'}${warningCount ? ` · ${warningCount} 个文件或目录无法读取` : ''}</p>
      ${rows.length ? suppliers ? supplierTable(rows) : recordTable(rows) : '<p class="analysis-empty">没有符合条件的验货报告。</p>'}</main>`;
  }

  function redraw({ reset = false, revealPreview = false } = {}) {
    const top = root.querySelector('.workspace').scrollTop;
    const previousChart = reset ? null : root.querySelector('.analysis-chart-scroll');
    const chartLeft = previousChart?.scrollLeft || 0;
    const chartPaddingLeft = previousChart?.style.paddingLeft || '';
    const chartPaddingRight = previousChart?.style.paddingRight || '';
    const previousList = root.querySelector('#analysis-inspections');
    const listTop = previousList?.scrollTop || 0;
    const listLeft = previousList?.scrollLeft || 0;
    const listPadding = previousList?.style.paddingBottom || '';
    draw();
    const workspace = root.querySelector('.workspace');
    workspace.scrollTop = top;
    const chart = root.querySelector('.analysis-chart-scroll');
    if (chart) {
      chart.style.paddingLeft = chartPaddingLeft;
      chart.style.paddingRight = chartPaddingRight;
      chart.scrollLeft = chartLeft;
    }
    const list = root.querySelector('#analysis-inspections');
    if (!list || reset) return;
    list.scrollLeft = listLeft;
    list.style.paddingBottom = listPadding;
    list.scrollTop = listTop;
    if (revealPreview) list.querySelector('.analysis-preview h3')?.scrollIntoView({ block: 'nearest' });
  }

  function scrollToInspection(index, month) {
    const workspace = root.querySelector('.workspace');
    const list = root.querySelector('#analysis-inspections');
    list.style.paddingBottom = '';
    const rows = list.querySelectorAll('.analysis-table > tbody > tr[data-inspection-row]');
    const first = month ? index : Math.max(0, Math.min(index - 2, rows.length - recordWindowSize));
    const headerHeight = list.querySelector('thead').offsetHeight;
    const origin = list.getBoundingClientRect().top - list.scrollTop;
    const firstTop = rows[first].getBoundingClientRect().top - origin - headerHeight;
    const targetBottom = rows[index].getBoundingClientRect().bottom - origin;
    const targetTop = month ? firstTop : Math.max(firstTop, targetBottom - list.clientHeight);
    if (month && targetTop > list.scrollHeight - list.clientHeight) {
      const limit = parseFloat(getComputedStyle(list).maxHeight);
      list.style.paddingBottom = `${Math.max(0, Math.ceil(targetTop + limit - list.scrollHeight))}px`;
    }
    list.scrollTop = targetTop;
    const visible = workspace.getBoundingClientRect(), bounds = list.getBoundingClientRect();
    if (bounds.bottom > visible.bottom) workspace.scrollTop += Math.min(bounds.bottom - visible.bottom, Math.max(0, bounds.top - visible.top));
    else if (bounds.top < visible.top) workspace.scrollTop += bounds.top - visible.top;
    list.focus({ preventScroll: true });
    return rows[index];
  }

  function clearInspectionHighlight() {
    root.querySelectorAll('.analysis-inspection-target').forEach(element => element.classList.remove('analysis-inspection-target'));
  }

  function revealChartBar(bar) {
    const chart = bar.closest('.analysis-chart-scroll');
    const visible = chart.getBoundingClientRect(), bounds = bar.getBoundingClientRect();
    if (bounds.left >= visible.left && bounds.right <= visible.left + chart.clientWidth) return;

    const centre = visible.left + chart.clientWidth / 2;
    const scrollTarget = () => {
      const rect = bar.getBoundingClientRect();
      return chart.scrollLeft + rect.left + rect.width / 2 - centre;
    };
    const target = scrollTarget();
    const maxScroll = chart.scrollWidth - chart.clientWidth;
    // Provide room to centre the end bars when the graph itself ends before the target.
    if (target < 0) chart.style.paddingLeft = `${(parseFloat(chart.style.paddingLeft) || 0) + Math.ceil(-target)}px`;
    if (target > maxScroll) chart.style.paddingRight = `${(parseFloat(chart.style.paddingRight) || 0) + Math.ceil(target - maxScroll)}px`;
    chart.scrollLeft = scrollTarget();
  }

  function highlightInspection(file, row, revealBar = false) {
    clearTimeout(highlightTimer);
    const bar = root.querySelector(`.analysis-bar[data-id="${CSS.escape(file)}"]`);
    const replay = row.classList.contains('analysis-inspection-target');
    clearInspectionHighlight();
    for (const element of [row, bar]) element?.style.removeProperty('--inspection-highlight-delay');
    if (replay) void row.offsetWidth;
    highlightedInspection = file;
    highlightStartedAt = performance.now();
    row.classList.add('analysis-inspection-target');
    bar?.classList.add('analysis-inspection-target');
    if (revealBar && bar) revealChartBar(bar);
    highlightTimer = setTimeout(() => {
      highlightedInspection = null;
      clearInspectionHighlight();
    }, 3000);
  }

  root.addEventListener('click', event => {
    const row = event.target.closest('#analysis-inspections tr[data-inspection-row]');
    if (row && !event.target.closest('button')) highlightInspection(row.dataset.inspectionRow, row, true);
  });

  async function run(action, id) {
    switch (action) {
      case 'analysis-folder': return qc.openReportFolder(id);
      case 'analysis-edit': return editReport(id, activeView);
      case 'analysis-refresh': await refresh(); break;
      case 'analysis-reset': filters = {}; selectedReport = detail = null; break;
      case 'analysis-sort': sortDirection = sortKey === id ? -sortDirection : id === 'name' ? 1 : -1; sortKey = id; break;
      case 'analysis-supplier': expandedSupplier = expandedSupplier === id ? null : id; selectedReport = detail = null; break;
      case 'analysis-month':
      case 'analysis-chart': {
        const monthClick = action === 'analysis-month';
        const supplierReports = visibleReports('suppliers').filter(report => report.supplier === expandedSupplier);
        const index = supplierReports.findIndex(report => monthClick ? monthOf(report) === id : report.file === id);
        if (index < 0) return;
        const row = scrollToInspection(index, monthClick);
        highlightInspection(supplierReports[index].file, row);
        return;
      }
      case 'analysis-report': {
        if (selectedReport === id) {
          selectedReport = detail = null;
        } else {
          detail = await qc.reportOpening(id);
          selectedReport = id;
        }
        redraw({ revealPreview: Boolean(selectedReport) });
        const row = root.querySelector(`#analysis-inspections tr[data-inspection-row="${CSS.escape(id)}"]`);
        if (row) highlightInspection(id, row, true);
        return;
      }
    }
    redraw({ reset: ['analysis-refresh', 'analysis-supplier', 'analysis-reset'].includes(action) });
  }

  function filter(form) {
    filters = Object.fromEntries(new FormData(form));
    filters.keyword = filters.keyword.trim();
    filters.supplier = filters.supplier.trim();
    selectedReport = detail = null;
    redraw({ reset: true });
  }

  return { view, run, refresh, filter, supplierNames };
}
