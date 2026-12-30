// One switch for the whole app: is FotMob answering right now?
//
// FotMob refuses whole networks for stretches at a time, and every page that asks
// it does so by several spellings of a name, one after another. Each page used to
// find the refusal out for itself — a player page sent fourteen requests to a host
// that had already said no — and on a phone each of those is a round trip the
// reader waits through before the source that does answer is even asked.
//
// Two refusals in a row rest it; anything it does answer clears that at once.

const REST_REFUSED_MS = 5 * 60_000;
/** A dropped connection is as likely to be the phone's: a short rest only. */
const REST_UNREACHABLE_MS = 30_000;

let strikes = 0;
let until = 0;

export const fmbDown = (): boolean => Date.now() < until;

const strike = (rest: number) => {
  strikes++;
  if (strikes >= 2) until = Date.now() + rest;
};

/** fetch() for FotMob: fails at once while it is resting. */
export async function fmbFetch(url: string, init?: RequestInit): Promise<Response> {
  if (fmbDown()) throw new Error('FotMob is not answering');
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e) {
    strike(REST_UNREACHABLE_MS);
    throw e;
  }
  if (res.status === 403 || res.status === 429 || res.status >= 500) strike(REST_REFUSED_MS);
  else { strikes = 0; until = 0; }
  return res;
}
