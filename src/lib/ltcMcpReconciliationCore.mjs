// Vendored from LTC 72d43dd8ed288ac7eda7373d6418c9db67a800c1: portfolioMovement.js + portfolioReconciliation.js.
// Pure recorded-period reconciliation. Do not infer realized returns from deposits.
// A mixed snapshot records one signed net capital flow and positive credited
// interest. Neither component may be inferred from an unexplained balance delta.
const amount = value => {
  if (value == null || (typeof value !== 'number' && typeof value !== 'string') || !String(value).trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
export function mixedMovement(deltaValue, flowValue, interestValue) {
  const delta = amount(deltaValue), cashFlow = amount(flowValue), confirmedEarning = amount(interestValue);
  if (delta === null || cashFlow === null || confirmedEarning === null || cashFlow === 0 || confirmedEarning <= 0
      || Math.abs(delta - cashFlow - confirmedEarning) > 0.005000001) return null;
  return {cashFlow,confirmedEarning};
}
export const readMixedMovement = row => row?.changeType === 'mixed'
  ? mixedMovement(row.observedEarning,row.cashFlow,row.confirmedEarning) : null;
export const hasRecordedInterest = row => row?.changeType === 'earning' || Boolean(readMixedMovement(row));
export const recordedInterest = row => row?.changeType === 'mixed'
  ? readMixedMovement(row)?.confirmedEarning ?? 0
  : row?.changeType === 'earning' ? Number(row.confirmedEarning ?? row.observedEarning ?? 0) : 0;
export const hasCapitalMovement = row => ['deposit','withdrawal'].includes(row?.changeType) || Boolean(readMixedMovement(row));

// Read-only reconciliation of the observed period, never lifetime earnings.
// The first observation is an opening valuation, not a movement in the period.
const number = value => {
  if (value == null || value === '' || (typeof value !== 'number' && typeof value !== 'string') || !String(value).trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const time = value => {
  if (value == null || value === '') return NaN;
  if (typeof value.toDate === 'function') return value.toDate().getTime();
  if (typeof value.seconds === 'number') return value.seconds * 1000 + (value.nanoseconds || 0) / 1e6;
  return new Date(value).getTime();
};
const close = (a,b) => Math.abs(a-b) <= 0.02000001;
const round = n => Math.round(n * 100) / 100;

export function reconcilePortfolioPeriod(position = {}, snapshots = []) {
  const issues = [];
  const flag = (code, row) => issues.push({ code, snapshotId: row?.id ?? null });
  const rows = (Array.isArray(snapshots) ? snapshots : []).filter(row => position.id != null && row?.positionId === position.id)
    .map(row => ({ row, at: time(row.capturedAt), balance: number(row.balance) }))
    .sort((a,b) => a.at-b.at);
  const result = {
    status: 'insufficient_history', openingBalance: null, closingBalance: null,
    periodStart: null, periodEnd: null, deposits: 0, withdrawals: 0,
    creditedEarnings: 0, valuationChange: 0, adjustments: 0,
    unexplainedChange: null, periodGain: null, issues, observationCount: rows.length,
    reportedLifetimeEarnings: number(position.realizedEarnings),
  };
  if (rows.length < 2) return result;
  const isFund = position.category === 'FCI' || position.trackingMode === 'NAV';
  const valid = rows.every(({row,at,balance}) => {
    const ok = Number.isFinite(at) && balance !== null && balance >= 0 && Boolean(position.currency) && row.currency === position.currency;
    if (!ok) flag('invalid_observation',row);
    return ok;
  });
  if (!valid) return { ...result, status: 'needs_review' };
  const first = rows[0], last = rows[rows.length-1];
  result.openingBalance = first.balance;
  result.closingBalance = last.balance;
  result.periodStart = new Date(first.at).toISOString();
  result.periodEnd = new Date(last.at).toISOString();
  for (let i=1; i<rows.length; i++) {
    const prev = rows[i-1], cur = rows[i], row = cur.row;
    const delta = cur.balance-prev.balance;
    const observed = number(row.observedEarning);
    const flow = number(row.cashFlow);
    const earning = number(row.confirmedEarning);
    if (cur.at <= prev.at) { flag('ambiguous_order',row); continue; }
    if (observed === null || !close(delta, observed)) { flag('balance_sequence_mismatch',row); continue; }
    const type = row.changeType;
    if (type === 'deposit' || type === 'withdrawal') {
      if ((type === 'deposit' ? observed <= 0 : observed >= 0)
        || (flow !== null && !close(flow,observed)) || (earning !== null && !close(earning,0))) {
        flag('capital_classification_mismatch',row); continue;
      }
      if (type === 'deposit') result.deposits += observed;
      else result.withdrawals -= observed;
    } else if (type === 'mixed') {
      const mixed = readMixedMovement(row);
      if (isFund || !mixed) { flag('earning_classification_mismatch',row); continue; }
      result.creditedEarnings += mixed.confirmedEarning;
      result.deposits += Math.max(0,mixed.cashFlow);
      result.withdrawals += Math.max(0,-mixed.cashFlow);
    } else if (type === 'earning') {
      if (isFund || earning === null || earning < 0 || !close(earning,observed) || (flow !== null && !close(flow,0))) {
        flag('earning_classification_mismatch',row); continue;
      }
      result.creditedEarnings += earning;
    } else if (type === 'valuation') {
      // Only fixed-unit NAV observations can establish valuation independently
      // of a possible subscription/redemption. Other valuations need evidence.
      const a = number(prev.row.shares), b = number(row.shares);
      const navA = number(prev.row.nav), navB = number(row.nav);
      if (!isFund || a === null || b === null || a <= 0 || b !== a || navA === null || navB === null || navA <= 0 || navB <= 0
        || !close(prev.balance,a*navA) || !close(cur.balance,b*navB)
        || (flow !== null && !close(flow,0)) || (earning !== null && !close(earning,0))) {
        flag('valuation_requires_evidence',row); continue;
      }
      result.valuationChange += delta;
    } else if (type === 'adjustment') {
      result.adjustments += delta;
      flag('adjustment_requires_review',row);
    } else {
      flag('unclassified_movement',row);
    }
  }
  const explained = result.deposits-result.withdrawals+result.creditedEarnings+result.valuationChange+result.adjustments;
  result.unexplainedChange = round(last.balance-first.balance-explained);
  if (!close(result.unexplainedChange,0)) flag('unexplained_balance_change');
  const current = number(position.balance);
  if (current === null || !close(current,last.balance)) flag('current_balance_not_reconciled');
  for (const key of ['deposits','withdrawals','creditedEarnings','valuationChange','adjustments']) result[key] = round(result[key]);
  if (!issues.length) {
    result.status = 'reconciled_recorded_period';
    result.periodGain = round(result.creditedEarnings+result.valuationChange);
  } else result.status = 'needs_review';
  return result;
}
