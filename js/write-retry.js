// Writes that may be repeated safely.
//
// A write (insert, update, delete, upload) is repeated ONLY when the caller says, in a policy, that a
// repeat cannot create a second row or overwrite newer data. A write with no policy is never repeated.
//
// A failed write is one of three kinds:
//   refused  429 / 503: the request never ran (the server was overloaded), so repeating is always safe;
//   unknown  502 / 504 / network drop: the database may have committed and only the reply was lost,
//            so a repeat is allowed only when the policy says it is idempotent, or after `verify()`
//            has looked at what is stored;
//   final    anything else (a rule said no, bad data, not signed in): returned at once, never repeated.
//
// Policy flags:
//   idempotent                 repeating the same request gives the same stored result (set-to-value,
//                              delete by key, upsert by key, insert with a client-made primary key)
//   duplicateIsSuccess         a "duplicate key" answer on ANY attempt means the wanted row already exists
//   duplicateOnRepeatIsSuccess the same, but only on a repeat (the first attempt's row used a fresh client
//                              id, so a duplicate can only be our own earlier attempt)
//   verify()                   -> 'landed' | 'newer' | 'absent' | 'unknown'; asked before repeating after an
//                              unknown failure. landed: stop, it is stored. newer: something newer is
//                              stored, so stop and overwrite nothing. absent: repeat. unknown: could not
//                              look, so wait and look again instead of writing blind.
// Same waits as reads: 0.3 s, 0.8 s, 1.8 s, with jitter.
const AteWithMeWrites = (() => {
  const RETRY_DELAYS_MS = [300, 800, 1800];
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms + Math.random() * ms * 0.5));

  // PostgREST results carry `status`; Storage errors carry `statusCode`.
  function statusOf(result) {
    const error = result && result.error;
    return Number(result && result.status) || Number(error && (error.statusCode || error.status)) || 0;
  }

  function messageOf(result) {
    const error = result && result.error;
    return String((error && (error.message || error)) || '');
  }

  function failureKind(result) {
    const status = statusOf(result);
    if (status === 429 || status === 503) return 'refused';
    if (status === 502 || status === 504 || status === 408) return 'unknown';
    if (!status) return /fetch|network|timeout|abort/i.test(messageOf(result)) ? 'unknown' : 'final';
    return 'final';
  }

  function isDuplicate(result) {
    const error = result && result.error;
    return !!error && (error.code === '23505' || statusOf(result) === 409 || /duplicate key|already exists/i.test(messageOf(result)));
  }

  async function attemptOnce(call) {
    try {
      const result = await call();
      return result || { data: null, error: { message: 'empty response' }, status: 0 };
    } catch (err) {
      return { data: null, error: { message: String((err && err.message) || err) }, status: 0 };
    }
  }

  // A speed limit set by the admin (migration 035) answers "rate_limit_reached". It is final (repeating
  // cannot help), and the person is told once, by a notice any page shows, in plain words.
  function isRateLimited(result) {
    const error = result && result.error;
    return !!error && /rate_limit_reached/.test(String(error.message || '') + ' ' + String(error.details || ''));
  }

  function announceRateLimited(result) {
    if (typeof window === 'undefined' || !window || typeof window.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return;
    try {
      window.dispatchEvent(new CustomEvent('atewithme:rate-limited', { detail: { key: String((result.error && result.error.details) || '') } }));
    } catch (e) { /* the notice is a courtesy; the refusal itself is already returned */ }
  }

  async function write(call, policy) {
    const result = await writeInner(call, policy);
    if (result && result.error && isRateLimited(result)) {
      result.rateLimited = true;
      announceRateLimited(result);
    }
    return result;
  }

  async function writeInner(call, policy) {
    const p = policy || null;
    let last = null;
    let mustVerify = false;
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
      if (attempt > 0) {
        await pause(RETRY_DELAYS_MS[attempt - 1]);
        if (mustVerify && p.verify) {
          const seen = await p.verify();
          if (seen === 'landed') return { data: null, error: null, outcome: 'landed' };
          if (seen === 'newer') return { data: null, error: null, outcome: 'skipped-newer' };
          if (seen === 'unknown') continue;
        }
      }
      last = await attemptOnce(call);
      if (!last.error) return last;
      if (p && isDuplicate(last) && (p.duplicateIsSuccess || (attempt > 0 && p.duplicateOnRepeatIsSuccess))) {
        return { data: null, error: null, status: last.status, outcome: 'duplicate' };
      }
      if (!p) return last;
      const kind = failureKind(last);
      if (kind === 'final') return last;
      if (kind === 'unknown') {
        if (!p.idempotent && !p.verify) return last;
        mustVerify = true;
      }
    }
    return last;
  }

  return { write, failureKind, isDuplicate, isRateLimited, statusOf, RETRY_DELAYS_MS };
})();
