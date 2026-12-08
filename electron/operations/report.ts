import {
  NO_EVIDENCE, REPORT_CATEGORIES, REPORT_SCOPE, RISKS, categoryFor, detailLabel, detailValue, eventTypeLabel, statusLabel,
  type OperationsEvent, type OperationsReport, type ReportCategory, type ReportQuery, type ReportSection,
} from './model.js';

export function buildReport(timeline: OperationsEvent[], period: ReportQuery, generatedAt: string): OperationsReport {
  const byRisk = { information: 0, attention: 0, critical: 0 };
  const sections = (Object.keys(REPORT_CATEGORIES) as ReportCategory[])
    .map((category): ReportSection => ({ category, eventIds: [] }));
  const evidence = new Map(sections.map(section => [section.category, section.eventIds]));
  const critical: string[] = [];
  const attention: string[] = [];
  for (const event of timeline) {
    byRisk[event.risk]++;
    const category = categoryFor(event.type);
    if (category) evidence.get(category)?.push(event.id);
    if (event.risk === 'critical') critical.push(event.id);
    else if (event.risk === 'attention') attention.push(event.id);
  }

  const recommendations: OperationsReport['recommendations'] = [];
  if (critical.length) recommendations.push({
    description: 'Examiner en priorité les événements classés critiques et vérifier leur contexte auprès de la source indiquée.',
    eventIds: critical,
  });
  if (attention.length) recommendations.push({
    description: 'Examiner les événements signalés « Attention » avant de décider si une action est nécessaire.',
    eventIds: attention,
  });
  return { version: 1, generatedAt, period, summary: { total: timeline.length, byRisk }, sections, timeline, recommendations };
}

function escape(value: string | boolean | number): string {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]!);
}

function eventRow(event: OperationsEvent): string {
  const details = Object.entries(event.details ?? {}).map(([key, value]) =>
    `<dt>${escape(detailLabel(key))}</dt><dd>${escape(detailValue(key, value))}</dd>`);
  const type = eventTypeLabel(event.type);
  return `<tr><td><time datetime="${escape(event.at)}">${escape(event.at)}</time></td>
    <td>${escape(type)}${type !== event.type ? `<br><small>${escape(event.type)}</small>` : ''}</td>
    <td>${escape(event.description)}${details.length ? `<dl>${details.join('')}</dl>` : ''}</td>
    <td>${escape(event.source)}</td><td>${escape(RISKS[event.risk])}</td><td>${escape(statusLabel(event.status))}</td>
    <td><code>${escape(event.id)}</code></td></tr>`;
}

function eventTable(events: OperationsEvent[]): string {
  return events.length ? `<table><thead><tr><th scope="col">Date (UTC)</th><th scope="col">Type</th>
    <th scope="col">Événement</th><th scope="col">Source</th><th scope="col">Risque</th><th scope="col">État</th>
    <th scope="col">Identifiant</th></tr></thead><tbody>${events.map(eventRow).join('')}</tbody></table>` :
    `<p>${NO_EVIDENCE}</p>`;
}

export function reportHtml(report: OperationsReport): string {
  const index = new Map(report.timeline.map(event => [event.id, event]));
  const period = report.period.from || report.period.to ?
    `Du ${escape(report.period.from ?? 'début du journal conservé')} au ${escape(report.period.to ?? 'dernier événement conservé')}.` :
    'Toute la période disponible dans le journal conservé.';
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Rapport de sécurité local</title>
<style>
body{font-family:system-ui,sans-serif;line-height:1.5;color:#17233a;margin:2rem}
h1,h2{line-height:1.2} h2{margin-top:1.5rem;break-after:avoid}
table{border-collapse:collapse;width:100%;font-size:.9em} thead{display:table-header-group} tr{break-inside:avoid}
th,td{border:1px solid #bbc7d8;text-align:left;padding:.4rem;vertical-align:top;overflow-wrap:anywhere}
th{background:#eef3fa} dt{font-weight:bold} dd{margin:0}
@media print{body{margin:0} table{font-size:.75em}}
</style>
</head><body><main>
<h1>Rapport de sécurité local</h1><p>${REPORT_SCOPE}</p>
<p>Généré le <time datetime="${escape(report.generatedAt)}">${escape(report.generatedAt)}</time> (UTC).
${period}</p>
<h2>Synthèse</h2><p>${escape(report.summary.total)} événement(s) consigné(s) :
${escape(report.summary.byRisk.information)} information(s), ${escape(report.summary.byRisk.attention)} signalement(s) « Attention » et
${escape(report.summary.byRisk.critical)} événement(s) critique(s).</p>
${report.sections.map(section => `<section><h2>${escape(REPORT_CATEGORIES[section.category])}</h2>${eventTable(
    section.eventIds.flatMap(id => index.get(id) ?? []))}</section>`).join('\n')}
<section><h2>Recommandations</h2><p>Les identifiants renvoient aux événements consignés dans ce rapport.</p>
${report.recommendations.length ? `<ul>${report.recommendations.map(recommendation =>
    `<li>${escape(recommendation.description)} <small>Événements : ${recommendation.eventIds.map(escape).join(', ')}.</small></li>`).join('')}</ul>` :
    '<p>Aucune recommandation dérivée des événements consignés dans cette période.</p>'}</section>
<section><h2>Chronologie</h2>${eventTable(report.timeline)}</section>
</main></body></html>`;
}

export function reportJson(report: OperationsReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}
